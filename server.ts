import express, { type Request, type Response } from 'express';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Per-IP rate limiter for outbound validator & M3U parsing requests
const rateMap = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT_MAX = 80;
const RATE_WINDOW_MS = 60_000;
const RATE_MAP_MAX_SIZE = 10_000;
let lastRateCleanup = 0;

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  // Periodic pruning so rotating IPs cannot bloat memory
  if (rateMap.size > 1000 && now - lastRateCleanup > 30_000) {
    lastRateCleanup = now;
    for (const [key, val] of rateMap) {
      if (now > val.resetAt) rateMap.delete(key);
    }
  }
  const entry = rateMap.get(ip);
  if (!entry || now > entry.resetAt) {
    if (!entry && rateMap.size >= RATE_MAP_MAX_SIZE) {
      const oldestKey = rateMap.keys().next().value;
      if (oldestKey !== undefined) rateMap.delete(oldestKey);
    }
    rateMap.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  if (entry.count >= RATE_LIMIT_MAX) return false;
  entry.count += 1;
  return true;
}

function isPrivateOrBlockedIp(ip: string): boolean {
  const normalized = ip.toLowerCase().trim();
  if (normalized === '::1' || normalized === '::' || normalized === '0.0.0.0') return true;
  if (normalized.startsWith('::ffff:')) {
    return isPrivateOrBlockedIp(normalized.slice(7));
  }
  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((p) => Number.isNaN(p))) return true;
    const [a, b, c] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a === 192 && b === 0 && c === 2) return true;
    if (a === 198 && b === 51 && c === 100) return true;
    if (a === 203 && b === 0 && c === 113) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(normalized)) {
    if (
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe80:') ||
      normalized.startsWith('ff') ||
      normalized.startsWith('100::')
    ) {
      return true;
    }
    return false;
  }
  return true;
}

// Short-TTL bounded cache for verified public DNS lookups (eliminates repeated dns.lookup on every HLS segment)
const SAFE_DNS_CACHE_MAX = 500;
const SAFE_DNS_CACHE_TTL_MS = 5 * 60_000;
const safeDnsCache = new Map<string, number>();

async function assertSafeExternalUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL syntax. Provide a full http:// or https:// URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Unsupported URL protocol. Only http:// and https:// URLs are permitted.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Embedded credentials in URLs are not permitted.');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname === 'metadata.google.internal'
  ) {
    throw new Error('Blocked hostname: internal or local addresses cannot be accessed.');
  }
  if (net.isIP(hostname)) {
    if (isPrivateOrBlockedIp(hostname)) {
      throw new Error('Blocked IP address: private, loopback, or metadata ranges are not allowed.');
    }
    return parsed;
  }
  const cachedExpiry = safeDnsCache.get(hostname);
  if (cachedExpiry && cachedExpiry > Date.now()) {
    return parsed;
  }
  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await dns.lookup(hostname, { all: true });
  } catch {
    throw new Error(`DNS lookup failed for "${hostname}". Verify the domain name is reachable.`);
  }
  if (!addresses.length) {
    throw new Error(`No DNS records resolved for "${hostname}".`);
  }
  for (const addr of addresses) {
    if (isPrivateOrBlockedIp(addr.address)) {
      throw new Error('Blocked destination: hostname resolves to a private or internal network address.');
    }
  }
  if (safeDnsCache.size >= SAFE_DNS_CACHE_MAX) {
    const now = Date.now();
    for (const [host, exp] of safeDnsCache) {
      if (exp <= now) safeDnsCache.delete(host);
    }
    while (safeDnsCache.size >= SAFE_DNS_CACHE_MAX) {
      const oldest = safeDnsCache.keys().next().value;
      if (oldest === undefined) break;
      safeDnsCache.delete(oldest);
    }
  }
  safeDnsCache.set(hostname, Date.now() + SAFE_DNS_CACHE_TTL_MS);
  return parsed;
}

function sanitizeHeaderValue(val: unknown, maxLen: number): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > maxLen) return null;
  if (/[\r\n\0]/.test(trimmed)) return null;
  return trimmed;
}

const FORBIDDEN_HEADERS = new Set([
  'host', 'cookie', 'set-cookie', 'authorization', 'connection',
  'content-length', 'transfer-encoding', 'upgrade', 'proxy-authorization',
  'x-forwarded-for', 'x-real-ip', 'te', 'trailer', 'keep-alive',
]);

function buildSafeHeaders(userAgent?: unknown, referer?: unknown, customHeadersRaw?: unknown): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': 'SSM-TV-Validator/1.0 (+https://ssm-tv.app)',
    'Accept': 'application/vnd.apple.mpegurl, application/x-mpegURL, application/dash+xml, video/mp4, */*;q=0.8',
    'Range': 'bytes=0-65535',
  };

  const ua = sanitizeHeaderValue(userAgent, 256);
  if (ua) headers['User-Agent'] = ua;

  const ref = sanitizeHeaderValue(referer, 512);
  if (ref && /^https?:\/\//i.test(ref)) headers['Referer'] = ref;

  if (typeof customHeadersRaw === 'string' && customHeadersRaw.trim()) {
    const trimmed = customHeadersRaw.trim().slice(0, 1024);
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed) as Record<string, unknown>;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          let count = 0;
          for (const [k, v] of Object.entries(parsed)) {
            if (count >= 8) break;
            const key = k.trim();
            if (!/^[a-zA-Z0-9-]+$/.test(key) || FORBIDDEN_HEADERS.has(key.toLowerCase())) continue;
            const safeVal = sanitizeHeaderValue(v, 256);
            if (safeVal) {
              headers[key] = safeVal;
              count += 1;
            }
          }
        }
      } catch {
        // ignore invalid optional JSON
      }
    } else {
      const lines = trimmed.split(/\r?\n/).slice(0, 8);
      for (const line of lines) {
        const idx = line.indexOf(':');
        if (idx <= 0) continue;
        const key = line.slice(0, idx).trim();
        if (!/^[a-zA-Z0-9-]+$/.test(key) || FORBIDDEN_HEADERS.has(key.toLowerCase())) continue;
        const safeVal = sanitizeHeaderValue(line.slice(idx + 1), 256);
        if (safeVal) headers[key] = safeVal;
      }
    }
  }
  return headers;
}

async function readBoundedText(response: globalThis.Response, maxBytes = 65536): Promise<{ text: string; bytesRead: number }> {
  const reader = response.body?.getReader();
  if (!reader) return { text: '', bytesRead: 0 };
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const remaining = maxBytes - total;
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      chunks.push(slice);
      total += slice.byteLength;
      if (value.byteLength >= remaining) break;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { text: new TextDecoder('utf-8', { fatal: false }).decode(combined), bytesRead: total };
}

function safeHttpUrl(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return '';
  try {
    const u = new URL(trimmed);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString().slice(0, 1024) : '';
  } catch {
    return '';
  }
}

// ===================================================================
// IPTV-ORG Public Metadata & Playlist Discovery Cache
// ===================================================================
interface IptvChannelRaw {
  id: string;
  name: string;
  alt_names?: string[];
  network?: string | null;
  owners?: string[];
  country: string;
  categories?: string[];
  is_nsfw?: boolean;
  closed?: string | null;
  website?: string | null;
}

interface IptvLogoRaw {
  channel: string;
  url: string;
  format?: string | null;
}

interface IptvCountryRaw {
  name: string;
  code: string;
  languages?: string[];
  flag?: string;
}

interface IptvCategoryRaw {
  id: string;
  name: string;
}

interface IptvLanguageRaw {
  name: string;
  code: string;
}

interface IptvStreamRaw {
  channel: string | null;
  feed?: string | null;
  title?: string | null;
  url: string;
  quality?: string | null;
  labels?: string[];
  user_agent?: string | null;
  referrer?: string | null;
}

export interface DiscoveredStreamCandidate {
  url: string;
  protocol: 'HLS' | 'MP4' | 'DASH';
  quality: string;
  title?: string;
  userAgent?: string;
  referer?: string;
  labels?: string[];
}

export interface DiscoveredChannel {
  id: string;
  tvgId: string;
  name: string;
  broadcaster: string;
  countryCode: string;
  countryName: string;
  categoryRaw: string;
  language: string;
  logoUrl: string;
  officialWebsiteUrl: string;
  streamUrl: string;
  protocol: 'HLS' | 'MP4' | 'DASH' | 'NONE';
  quality: string;
  userAgent: string;
  referer: string;
  candidateStreamCount?: number;
  streams?: DiscoveredStreamCandidate[];
  source: 'iptv-org-metadata' | 'iptv-org-streams' | 'iptv-org-playlist' | 'm3u-import';
  authorizationStatus: 'unverified_public' | 'website_only';
}

interface CatalogCache {
  fetchedAt: number;
  countries: IptvCountryRaw[];
  categories: IptvCategoryRaw[];
  languages: IptvLanguageRaw[];
  channels: IptvChannelRaw[];
  logoByChannel: Map<string, string>;
  streamsByChannel: Map<string, DiscoveredStreamCandidate[]>;
  totalStreamsIndexed: number;
  countryNameByCode: Map<string, string>;
  countryCounts: Map<string, number>;
  categoryCounts: Map<string, number>;
  languageNameByCode: Map<string, string>;
  countryLanguages: Map<string, string[]>;
}

const CATALOG_TTL_MS = 30 * 60 * 1000;
const PLAYLIST_TTL_MS = 15 * 60 * 1000;

let catalogCache: CatalogCache | null = null;
let catalogPromise: Promise<CatalogCache> | null = null;
const playlistCache = new Map<string, { fetchedAt: number; entries: ParsedM3UEntry[] }>();

interface ParsedM3UEntry {
  tvgId: string;
  name: string;
  cleanName: string;
  logoUrl: string;
  groupTitle: string;
  quality: string;
  streamUrl: string;
  protocol: 'HLS' | 'MP4' | 'DASH';
  userAgent: string;
  referer: string;
}

function detectProtocol(url: string): 'HLS' | 'MP4' | 'DASH' {
  const lower = url.toLowerCase();
  if (lower.includes('.mpd')) return 'DASH';
  if (lower.includes('.mp4') || lower.includes('.webm')) return 'MP4';
  return 'HLS';
}

function extractAttr(extinfLine: string, attr: string): string {
  const re = new RegExp(`${attr}="([^"]*)"`, 'i');
  const m = extinfLine.match(re);
  return m ? m[1].trim() : '';
}

function parseM3UContent(content: string, maxEntries = 500): ParsedM3UEntry[] {
  const lines = content.split(/\r?\n/);
  const results: ParsedM3UEntry[] = [];
  let currentExtInf = '';
  let currentUa = '';
  let currentRef = '';

  for (let i = 0; i < lines.length && results.length < maxEntries; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith('#EXTINF')) {
      currentExtInf = line;
      currentUa = '';
      currentRef = '';
      continue;
    }

    if (line.startsWith('#EXTVLCOPT:')) {
      const opt = line.slice('#EXTVLCOPT:'.length).trim();
      if (opt.toLowerCase().startsWith('http-user-agent=')) {
        currentUa = opt.slice('http-user-agent='.length).trim().slice(0, 256);
      } else if (opt.toLowerCase().startsWith('http-referrer=')) {
        currentRef = safeHttpUrl(opt.slice('http-referrer='.length).trim()).slice(0, 512);
      }
      continue;
    }

    if (line.startsWith('#')) continue;

    const streamUrl = safeHttpUrl(line);
    if (!streamUrl || !currentExtInf) {
      currentExtInf = '';
      continue;
    }

    const commaIdx = currentExtInf.lastIndexOf(',');
    const rawName = commaIdx >= 0 ? currentExtInf.slice(commaIdx + 1).trim() : 'Unknown Channel';
    const qualityMatch = rawName.match(/\((1080p|720p|576p|480p|360p|240p|4K|HD|SD)\)/i);
    const quality = qualityMatch ? qualityMatch[1] : 'Auto';
    const cleanName = rawName.replace(/\s*\((?:1080p|720p|576p|480p|360p|240p|4K|HD|SD|Geo-blocked|Not 24\/7|[^)]*)\)/gi, '').trim() || rawName;

    const tvgId = extractAttr(currentExtInf, 'tvg-id');
    const logoUrl = safeHttpUrl(extractAttr(currentExtInf, 'tvg-logo')).slice(0, 512);
    const groupTitle = extractAttr(currentExtInf, 'group-title').split(';')[0]?.trim() || 'General';
    const uaFromAttr = extractAttr(currentExtInf, 'http-user-agent');
    const refFromAttr = safeHttpUrl(extractAttr(currentExtInf, 'http-referrer'));

    results.push({
      tvgId,
      name: rawName.slice(0, 120),
      cleanName: cleanName.slice(0, 120),
      logoUrl,
      groupTitle: groupTitle.slice(0, 60),
      quality,
      streamUrl,
      protocol: detectProtocol(streamUrl),
      userAgent: (currentUa || uaFromAttr).slice(0, 256),
      referer: (currentRef || refFromAttr).slice(0, 512),
    });

    currentExtInf = '';
    currentUa = '';
    currentRef = '';
  }

  return results;
}

async function fetchJsonFromIptvOrg<T>(endpoint: string): Promise<T> {
  const allowedUrl = `https://iptv-org.github.io/api/${endpoint}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(allowedUrl, {
      headers: { 'User-Agent': 'SSM-TV-Catalog/1.0' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`IPTV-org API returned HTTP ${res.status} for ${endpoint}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timeout);
  }
}

function normalizeIptvCountryCode(code: string): string {
  const cc = code.toUpperCase().trim();
  if (cc === 'GB') return 'UK';
  return cc;
}

function normalizeIsoCountryCode(code: string): string {
  const cc = code.toUpperCase().trim();
  if (cc === 'UK') return 'GB';
  return cc;
}

function qualityScore(q?: string): number {
  const s = (q || '').toLowerCase();
  if (s.includes('4k') || s.includes('2160')) return 6;
  if (s.includes('1080')) return 5;
  if (s.includes('720')) return 4;
  if (s.includes('576') || s.includes('480')) return 3;
  if (s.includes('360') || s.includes('240')) return 2;
  return 1;
}

async function loadCatalogCache(forceRefresh = false): Promise<CatalogCache> {
  if (!forceRefresh && catalogCache && Date.now() - catalogCache.fetchedAt < CATALOG_TTL_MS) {
    return catalogCache;
  }
  if (!forceRefresh && catalogPromise) return catalogPromise;

  catalogPromise = (async () => {
    const [countries, categories, languages, rawChannels, rawLogos, rawStreams] = await Promise.all([
      fetchJsonFromIptvOrg<IptvCountryRaw[]>('countries.json'),
      fetchJsonFromIptvOrg<IptvCategoryRaw[]>('categories.json'),
      fetchJsonFromIptvOrg<IptvLanguageRaw[]>('languages.json'),
      fetchJsonFromIptvOrg<IptvChannelRaw[]>('channels.json'),
      fetchJsonFromIptvOrg<IptvLogoRaw[]>('logos.json').catch(() => [] as IptvLogoRaw[]),
      fetchJsonFromIptvOrg<IptvStreamRaw[]>('streams.json').catch(() => [] as IptvStreamRaw[]),
    ]);

    const logoByChannel = new Map<string, string>();
    for (const logo of rawLogos) {
      if (!logo.channel || logoByChannel.has(logo.channel)) continue;
      const safe = safeHttpUrl(logo.url);
      if (safe) logoByChannel.set(logo.channel, safe.slice(0, 512));
    }

    const streamsByChannel = new Map<string, DiscoveredStreamCandidate[]>();
    const seenUrlByChannel = new Map<string, Set<string>>();
    let totalStreamsIndexed = 0;
    for (const st of rawStreams) {
      if (!st.channel || !st.url) continue;
      const safeUrl = safeHttpUrl(st.url);
      if (!safeUrl) continue;
      const chId = st.channel.trim();
      let seen = seenUrlByChannel.get(chId);
      if (!seen) {
        seen = new Set<string>();
        seenUrlByChannel.set(chId, seen);
      }
      if (seen.has(safeUrl)) continue;
      seen.add(safeUrl);

      const candidate: DiscoveredStreamCandidate = {
        url: safeUrl,
        protocol: detectProtocol(safeUrl),
        quality: (st.quality || 'Auto').slice(0, 32),
        ...(st.title ? { title: st.title.slice(0, 80) } : {}),
        ...(st.user_agent ? { userAgent: st.user_agent.slice(0, 256) } : {}),
        ...(st.referrer && safeHttpUrl(st.referrer) ? { referer: safeHttpUrl(st.referrer).slice(0, 512) } : {}),
        ...(Array.isArray(st.labels) && st.labels.length ? { labels: st.labels.slice(0, 5) } : {}),
      };
      let list = streamsByChannel.get(chId);
      if (!list) {
        list = [];
        streamsByChannel.set(chId, list);
      }
      list.push(candidate);
      totalStreamsIndexed += 1;
    }

    // Prioritize HTTPS, non-geo-blocked, higher-resolution candidates (cap stored candidates at 10 per channel)
    for (const [chId, list] of streamsByChannel.entries()) {
      list.sort((a, b) => {
        const aHttps = a.url.startsWith('https://') ? 20 : 0;
        const bHttps = b.url.startsWith('https://') ? 20 : 0;
        const aGeo = (a.labels || []).some((l) => /geo/i.test(l)) ? -10 : 0;
        const bGeo = (b.labels || []).some((l) => /geo/i.test(l)) ? -10 : 0;
        const aNot247 = (a.labels || []).some((l) => /not 24/i.test(l)) ? -3 : 0;
        const bNot247 = (b.labels || []).some((l) => /not 24/i.test(l)) ? -3 : 0;
        return bHttps + bGeo + bNot247 + qualityScore(b.quality) - (aHttps + aGeo + aNot247 + qualityScore(a.quality));
      });
      if (list.length > 10) streamsByChannel.set(chId, list.slice(0, 10));
    }

    const countryNameByCode = new Map<string, string>();
    const countryLanguages = new Map<string, string[]>();
    for (const c of countries) {
      const cc = c.code.toUpperCase();
      countryNameByCode.set(cc, c.name);
      countryLanguages.set(cc, c.languages || []);
      if (cc === 'GB') {
        countryNameByCode.set('UK', c.name);
        countryLanguages.set('UK', c.languages || []);
      }
    }

    const languageNameByCode = new Map<string, string>();
    for (const l of languages) {
      languageNameByCode.set(l.code.toLowerCase(), l.name);
    }

    const channels = rawChannels.filter((ch) => !ch.is_nsfw && !ch.closed);
    const countryCounts = new Map<string, number>();
    const categoryCounts = new Map<string, number>();
    for (const ch of channels) {
      const cc = normalizeIsoCountryCode(ch.country || '');
      if (cc) countryCounts.set(cc, (countryCounts.get(cc) || 0) + 1);
      for (const cat of ch.categories || ['general']) {
        const key = cat.toLowerCase();
        categoryCounts.set(key, (categoryCounts.get(key) || 0) + 1);
      }
    }

    const built: CatalogCache = {
      fetchedAt: Date.now(),
      countries,
      categories,
      languages,
      channels,
      logoByChannel,
      streamsByChannel,
      totalStreamsIndexed,
      countryNameByCode,
      countryCounts,
      categoryCounts,
      languageNameByCode,
      countryLanguages,
    };
    catalogCache = built;
    return built;
  })().finally(() => {
    catalogPromise = null;
  });

  return catalogPromise;
}

async function fetchCountryPlaylist(countryCodeLower: string): Promise<ParsedM3UEntry[]> {
  const safeCode = countryCodeLower.toLowerCase().trim();
  if (safeCode !== 'index' && !/^[a-z]{2}$/.test(safeCode)) {
    throw new Error('Invalid country code for playlist lookup.');
  }
  const cached = playlistCache.get(safeCode);
  if (cached && Date.now() - cached.fetchedAt < PLAYLIST_TTL_MS) {
    return cached.entries;
  }

  const url =
    safeCode === 'index'
      ? 'https://iptv-org.github.io/iptv/index.m3u'
      : `https://iptv-org.github.io/iptv/countries/${safeCode}.m3u`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'SSM-TV-Catalog/1.0' },
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const { text } = await readBoundedText(res, 2 * 1024 * 1024);
    const entries = parseM3UContent(text, 400);
    playlistCache.set(safeCode, { fetchedAt: Date.now(), entries });
    return entries;
  } finally {
    clearTimeout(timeout);
  }
}

function makeSlug(str: string, maxLen = 72): string {
  return (
    str
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, maxLen) || `ch-${Date.now()}`
  );
}

// ===================================================================
// Real Stream Validation
// ===================================================================
interface ValidationResult {
  valid: boolean;
  status: 'online' | 'offline' | 'drm_protected' | 'error' | 'expired' | 'no_stream';
  reasonCode: 'online' | 'offline' | 'http_403' | 'http_404' | 'http_429' | 'expired' | 'auth_required' | 'drm_protected' | 'unsupported_format' | 'timeout' | 'no_stream' | 'error';
  detectedProtocol: 'HLS' | 'MP4' | 'DASH' | 'UNKNOWN';
  httpStatus: number | null;
  contentType: string;
  corsAllowed: boolean;
  latencyMs: number;
  isLiveHint: boolean;
  drmDetected: boolean;
  qualityVariants: string[];
  finalUrl: string;
  message: string;
  checkedAt: string;
}

async function performRealStreamCheck(
  rawUrl: string,
  protocolHint: string,
  headers: Record<string, string>,
  timeoutMs = 7500,
): Promise<ValidationResult> {
  const checkedAt = new Date().toISOString();
  const start = Date.now();

  if (!rawUrl || !rawUrl.trim()) {
    return {
      valid: false,
      status: 'no_stream',
      reasonCode: 'no_stream',
      detectedProtocol: 'UNKNOWN',
      httpStatus: null,
      contentType: '',
      corsAllowed: false,
      latencyMs: 0,
      isLiveHint: false,
      drmDetected: false,
      qualityVariants: [],
      finalUrl: '',
      message: 'No stream URL configured — Website Only.',
      checkedAt,
    };
  }

  let currentUrl: URL;
  try {
    currentUrl = await assertSafeExternalUrl(rawUrl.trim());
  } catch (err) {
    return {
      valid: false,
      status: 'error',
      reasonCode: 'error',
      detectedProtocol: 'UNKNOWN',
      httpStatus: null,
      contentType: '',
      corsAllowed: false,
      latencyMs: Date.now() - start,
      isLiveHint: false,
      drmDetected: false,
      qualityVariants: [],
      finalUrl: '',
      message: err instanceof Error ? err.message : 'URL validation failed.',
      checkedAt,
    };
  }

  const MAX_REDIRECTS = 4;
  let response: globalThis.Response | null = null;
  // Single deadline covering redirects, headers, AND manifest body read so stalled hosts never hang indefinitely
  const overallController = new AbortController();
  const overallTimeout = setTimeout(() => overallController.abort(), timeoutMs);

  try {
    for (let i = 0; i <= MAX_REDIRECTS; i += 1) {
      response = await fetch(currentUrl.toString(), {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: overallController.signal,
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        await response.body?.cancel().catch(() => {});
        if (!location) throw new Error(`HTTP ${response.status} redirect without a Location header.`);
        currentUrl = await assertSafeExternalUrl(new URL(location, currentUrl).toString());
        response = null;
        continue;
      }
      break;
    }

    if (!response) {
      return {
        valid: false,
        status: 'error',
        reasonCode: 'error',
        detectedProtocol: 'UNKNOWN',
        httpStatus: null,
        contentType: '',
        corsAllowed: false,
        latencyMs: Date.now() - start,
        isLiveHint: false,
        drmDetected: false,
        qualityVariants: [],
        finalUrl: currentUrl.toString(),
        message: 'Too many redirects while checking stream URL.',
        checkedAt,
      };
    }

    const latencyMs = Date.now() - start;
    const httpStatus = response.status;
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const acao = (response.headers.get('access-control-allow-origin') || '').trim();
    const corsAllowed = acao === '*' || acao.length > 0;
    const urlPath = currentUrl.pathname.toLowerCase();

    if (httpStatus === 410) {
      await response.body?.cancel().catch(() => {});
      return {
        valid: false,
        status: 'expired',
        reasonCode: 'expired',
        detectedProtocol: 'UNKNOWN',
        httpStatus,
        contentType,
        corsAllowed,
        latencyMs,
        isLiveHint: false,
        drmDetected: false,
        qualityVariants: [],
        finalUrl: currentUrl.toString(),
        message: 'Expired URL (HTTP 410 Gone) — stream token or endpoint is no longer active.',
        checkedAt,
      };
    }

    if (httpStatus === 401) {
      await response.body?.cancel().catch(() => {});
      return {
        valid: false,
        status: 'drm_protected',
        reasonCode: 'auth_required',
        detectedProtocol: 'UNKNOWN',
        httpStatus,
        contentType,
        corsAllowed,
        latencyMs,
        isLiveHint: false,
        drmDetected: true,
        qualityVariants: [],
        finalUrl: currentUrl.toString(),
        message: 'Authorization Required (HTTP 401) — broadcaster requires valid credentials or signed token.',
        checkedAt,
      };
    }

    if (httpStatus === 403) {
      await response.body?.cancel().catch(() => {});
      return {
        valid: false,
        status: 'drm_protected',
        reasonCode: 'http_403',
        detectedProtocol: 'UNKNOWN',
        httpStatus,
        contentType,
        corsAllowed,
        latencyMs,
        isLiveHint: false,
        drmDetected: true,
        qualityVariants: [],
        finalUrl: currentUrl.toString(),
        message: 'HTTP 403 — Authorization Required, geo-restricted, or hotlinking blocked by broadcaster.',
        checkedAt,
      };
    }

    if (httpStatus === 404) {
      await response.body?.cancel().catch(() => {});
      return {
        valid: false,
        status: 'offline',
        reasonCode: 'http_404',
        detectedProtocol: 'UNKNOWN',
        httpStatus,
        contentType,
        corsAllowed,
        latencyMs,
        isLiveHint: false,
        drmDetected: false,
        qualityVariants: [],
        finalUrl: currentUrl.toString(),
        message: 'HTTP 404 — stream manifest or media file not found.',
        checkedAt,
      };
    }

    if (httpStatus === 429) {
      await response.body?.cancel().catch(() => {});
      return {
        valid: false,
        status: 'error',
        reasonCode: 'http_429',
        detectedProtocol: 'UNKNOWN',
        httpStatus,
        contentType,
        corsAllowed,
        latencyMs,
        isLiveHint: false,
        drmDetected: false,
        qualityVariants: [],
        finalUrl: currentUrl.toString(),
        message: 'HTTP 429 — host rate-limited server probe; direct browser playback may still work.',
        checkedAt,
      };
    }

    if (httpStatus >= 500 || (httpStatus !== 200 && httpStatus !== 206)) {
      await response.body?.cancel().catch(() => {});
      return {
        valid: false,
        status: 'offline',
        reasonCode: 'offline',
        detectedProtocol: 'UNKNOWN',
        httpStatus,
        contentType,
        corsAllowed,
        latencyMs,
        isLiveHint: false,
        drmDetected: false,
        qualityVariants: [],
        finalUrl: currentUrl.toString(),
        message: `Offline (HTTP ${httpStatus}) — broadcaster stream is currently unavailable.`,
        checkedAt,
      };
    }

    const looksLikeHls = protocolHint === 'HLS' || urlPath.endsWith('.m3u8') || contentType.includes('mpegurl');
    const looksLikeDash = protocolHint === 'DASH' || urlPath.endsWith('.mpd') || contentType.includes('dash+xml');
    const looksLikeMp4 =
      protocolHint === 'MP4' ||
      urlPath.endsWith('.mp4') ||
      contentType.includes('video/mp4') ||
      contentType.includes('video/webm');

    if (looksLikeHls || looksLikeDash || contentType.includes('text/') || contentType.includes('xml')) {
      const { text } = await readBoundedText(response, 65536);
      const trimmed = text.trimStart();

      if (trimmed.startsWith('#EXTM3U')) {
        const drmDetected =
          /#EXT-X-KEY:[^\n]*METHOD=(?!NONE)[A-Z0-9-]+/i.test(text) ||
          /#EXT-X-SESSION-KEY:/i.test(text);
        const isLiveHint = !/#EXT-X-ENDLIST/i.test(text);
        const variants = Array.from(text.matchAll(/RESOLUTION=(\d+x\d+)/gi))
          .map((m) => m[1])
          .filter((v, idx, arr) => arr.indexOf(v) === idx)
          .slice(0, 8);

        if (drmDetected) {
          return {
            valid: false,
            status: 'drm_protected',
            reasonCode: 'drm_protected',
            detectedProtocol: 'HLS',
            httpStatus,
            contentType,
            corsAllowed,
            latencyMs,
            isLiveHint,
            drmDetected: true,
            qualityVariants: variants,
            finalUrl: currentUrl.toString(),
            message: 'Authorization Required / DRM Protected — encrypted HLS manifest cannot be bypassed.',
            checkedAt,
          };
        }

        return {
          valid: true,
          status: 'online',
          reasonCode: 'online',
          detectedProtocol: 'HLS',
          httpStatus,
          contentType,
          corsAllowed,
          latencyMs,
          isLiveHint,
          drmDetected: false,
          qualityVariants: variants,
          finalUrl: currentUrl.toString(),
          message: `Verified HLS manifest (HTTP ${httpStatus}, ${variants.length ? `${variants.length} variant(s)` : 'media playlist'}, ${latencyMs} ms${corsAllowed ? ', CORS OK' : ', CORS header missing'}).`,
          checkedAt,
        };
      }

      if (trimmed.startsWith('<MPD') || trimmed.includes('<MPD ')) {
        const drmDetected = /<ContentProtection[\s>]/i.test(text);
        const isLiveHint = /type=["']dynamic["']/i.test(text);
        const heights = Array.from(text.matchAll(/height=["'](\d+)["']/gi))
          .map((m) => `${m[1]}p`)
          .filter((v, idx, arr) => arr.indexOf(v) === idx)
          .slice(0, 8);

        if (drmDetected) {
          return {
            valid: false,
            status: 'drm_protected',
            reasonCode: 'drm_protected',
            detectedProtocol: 'DASH',
            httpStatus,
            contentType,
            corsAllowed,
            latencyMs,
            isLiveHint,
            drmDetected: true,
            qualityVariants: heights,
            finalUrl: currentUrl.toString(),
            message: 'Authorization Required / DRM Protected — MPEG-DASH manifest signals ContentProtection.',
            checkedAt,
          };
        }

        return {
          valid: true,
          status: 'online',
          reasonCode: 'online',
          detectedProtocol: 'DASH',
          httpStatus,
          contentType,
          corsAllowed,
          latencyMs,
          isLiveHint,
          drmDetected: false,
          qualityVariants: heights,
          finalUrl: currentUrl.toString(),
          message: `Verified MPEG-DASH manifest (HTTP ${httpStatus}, ${latencyMs} ms${corsAllowed ? ', CORS OK' : ', CORS header missing'}).`,
          checkedAt,
        };
      }

      return {
        valid: false,
        status: 'error',
        reasonCode: 'unsupported_format',
        detectedProtocol: 'UNKNOWN',
        httpStatus,
        contentType,
        corsAllowed,
        latencyMs,
        isLiveHint: false,
        drmDetected: false,
        qualityVariants: [],
        finalUrl: currentUrl.toString(),
        message: 'Unsupported Format — URL returned a webpage or non-stream content instead of an HLS/DASH manifest.',
        checkedAt,
      };
    }

    await response.body?.cancel().catch(() => {});

    if (looksLikeMp4 || contentType.startsWith('video/') || contentType.startsWith('application/octet-stream')) {
      return {
        valid: true,
        status: 'online',
        reasonCode: 'online',
        detectedProtocol: 'MP4',
        httpStatus,
        contentType,
        corsAllowed,
        latencyMs,
        isLiveHint: false,
        drmDetected: false,
        qualityVariants: [],
        finalUrl: currentUrl.toString(),
        message: `Verified video stream (HTTP ${httpStatus}, ${contentType || 'video'}, ${latencyMs} ms${corsAllowed ? ', CORS OK' : ', CORS header missing'}).`,
        checkedAt,
      };
    }

    return {
      valid: false,
      status: 'error',
      reasonCode: 'unsupported_format',
      detectedProtocol: 'UNKNOWN',
      httpStatus,
      contentType,
      corsAllowed,
      latencyMs,
      isLiveHint: false,
      drmDetected: false,
      qualityVariants: [],
      finalUrl: currentUrl.toString(),
      message: `Unsupported Format — unexpected Content-Type "${contentType || 'unknown'}". Expected HLS, DASH, or MP4.`,
      checkedAt,
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    const msg = isTimeout
      ? `Offline — connection timed out after ${Math.round(timeoutMs / 1000)} seconds.`
      : `Offline — ${err instanceof Error ? err.message : 'network error while validating stream.'}`;
    return {
      valid: false,
      status: 'offline',
      reasonCode: isTimeout ? 'timeout' : 'offline',
      detectedProtocol: 'UNKNOWN',
      httpStatus: null,
      contentType: '',
      corsAllowed: false,
      latencyMs,
      isLiveHint: false,
      drmDetected: false,
      qualityVariants: [],
      finalUrl: currentUrl.toString(),
      message: msg,
      checkedAt,
    };
  } finally {
    clearTimeout(overallTimeout);
  }
}

// Per-URL validation cache + in-flight deduplication to avoid re-probing the same stream URL repeatedly
const URL_CHECK_CACHE_MAX = 800;
const urlCheckCache = new Map<string, { expiresAt: number; result: ValidationResult }>();
const inFlightUrlChecks = new Map<string, Promise<ValidationResult>>();

function setUrlCheckCache(key: string, result: ValidationResult) {
  const now = Date.now();
  const ttlMs =
    result.valid
      ? 5 * 60_000
      : result.reasonCode === 'http_429'
        ? 60_000
        : result.reasonCode === 'http_404' || result.reasonCode === 'expired'
          ? 2 * 60_000
          : 75_000;
  if (urlCheckCache.size >= URL_CHECK_CACHE_MAX) {
    for (const [k, v] of urlCheckCache) {
      if (v.expiresAt <= now) urlCheckCache.delete(k);
    }
    while (urlCheckCache.size >= URL_CHECK_CACHE_MAX) {
      const oldest = urlCheckCache.keys().next().value;
      if (oldest === undefined) break;
      urlCheckCache.delete(oldest);
    }
  }
  urlCheckCache.set(key, { expiresAt: now + ttlMs, result });
}

async function performCachedStreamCheck(
  rawUrl: string,
  protocolHint: string,
  headers: Record<string, string>,
  timeoutMs = 3500,
  forceFresh = false,
): Promise<ValidationResult> {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return performRealStreamCheck(rawUrl, protocolHint, headers, timeoutMs);
  }
  const cacheKey = `${trimmed}|${protocolHint}|${headers['Referer'] || ''}|${headers['User-Agent'] || ''}`;
  if (!forceFresh) {
    const cached = urlCheckCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result;
    }
  }
  const existing = inFlightUrlChecks.get(cacheKey);
  if (existing) return existing;

  const task = performRealStreamCheck(trimmed, protocolHint, headers, timeoutMs)
    .then((result) => {
      setUrlCheckCache(cacheKey, result);
      return result;
    })
    .finally(() => {
      inFlightUrlChecks.delete(cacheKey);
    });
  inFlightUrlChecks.set(cacheKey, task);
  return task;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('X-XSS-Protection', '0');
    // Keep /api/tv/playlist.m3u and /api/stream/proxy accessible to TV/video players
    if (req.path.startsWith('/api/') && req.path !== '/api/tv/playlist.m3u' && req.path !== '/api/stream/proxy') {
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    }
    next();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      service: 'SSM TV',
      status: 'ok',
      catalogCached: Boolean(catalogCache),
      totalDiscoveredChannels: catalogCache?.channels.length ?? 0,
      timestamp: new Date().toISOString(),
    });
  });

  // Global countries, categories, and languages with real IPTV-org counts
  app.get('/api/catalog/meta', async (_req: Request, res: Response) => {
    try {
      const cache = await loadCatalogCache();
      const countries = cache.countries
        .map((c) => ({
          code: c.code.toUpperCase(),
          name: c.name,
          flag: c.flag || '',
          channelCount: cache.countryCounts.get(c.code.toUpperCase()) || 0,
        }))
        .filter((c) => c.channelCount > 0)
        .sort((a, b) => b.channelCount - a.channelCount || a.name.localeCompare(b.name));

      const categories = cache.categories
        .map((cat) => ({
          id: cat.id.toLowerCase(),
          name: cat.name,
          channelCount: cache.categoryCounts.get(cat.id.toLowerCase()) || 0,
        }))
        .sort((a, b) => b.channelCount - a.channelCount || a.name.localeCompare(b.name));

      res.setHeader('Cache-Control', 'public, max-age=180, stale-while-revalidate=600');
      res.json({
        totalChannels: cache.channels.length,
        totalStreamsIndexed: cache.totalStreamsIndexed,
        channelsWithStreams: cache.streamsByChannel.size,
        sportsChannelCount: cache.categoryCounts.get('sports') || 0,
        fetchedAt: new Date(cache.fetchedAt).toISOString(),
        countries,
        categories,
        languages: cache.languages.slice(0, 120),
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to reach IPTV-org metadata catalog.',
      });
    }
  });

  // Force refresh the server catalog cache (does not delete Firestore manual channels)
  let lastCatalogRefreshAt = 0;
  const CATALOG_REFRESH_COOLDOWN_MS = 20_000;
  app.post('/api/catalog/refresh', async (req: Request, res: Response) => {
    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(clientIp)) {
      res.status(429).json({ error: 'Too many requests. Please wait a minute and try again.' });
      return;
    }
    const now = Date.now();
    if (now - lastCatalogRefreshAt < CATALOG_REFRESH_COOLDOWN_MS) {
      const cache = await loadCatalogCache();
      res.json({
        refreshed: false,
        cached: true,
        totalChannels: cache.channels.length,
        totalStreamsIndexed: cache.totalStreamsIndexed,
        channelsWithStreams: cache.streamsByChannel.size,
        fetchedAt: new Date(cache.fetchedAt).toISOString(),
      });
      return;
    }
    lastCatalogRefreshAt = now;
    try {
      playlistCache.clear();
      const cache = await loadCatalogCache(true);
      res.json({
        refreshed: true,
        totalChannels: cache.channels.length,
        totalStreamsIndexed: cache.totalStreamsIndexed,
        channelsWithStreams: cache.streamsByChannel.size,
        fetchedAt: new Date(cache.fetchedAt).toISOString(),
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Catalog refresh failed.',
      });
    }
  });

  // Lookup candidate streams from IPTV-org streams.json for a specific channel
  app.get('/api/catalog/channel-streams', async (req: Request, res: Response) => {
    try {
      const cache = await loadCatalogCache();
      const tvgIdParam = String(req.query.tvgId || '').trim();
      const nameParam = String(req.query.name || '').toLowerCase().trim();
      const countryParam = normalizeIptvCountryCode(String(req.query.country || ''));

      let matchedChannel: IptvChannelRaw | undefined;
      if (tvgIdParam) {
        matchedChannel = cache.channels.find((c) => c.id.toLowerCase() === tvgIdParam.toLowerCase());
      }
      if (!matchedChannel && nameParam) {
        matchedChannel = cache.channels.find((c) => {
          const cc = (c.country || '').toUpperCase();
          if (countryParam && countryParam !== 'ALL' && cc !== countryParam) return false;
          return c.name.toLowerCase() === nameParam || (c.alt_names || []).some((a) => a.toLowerCase() === nameParam);
        });
      }

      if (!matchedChannel) {
        res.json({
          found: false,
          officialWebsiteUrl: '',
          logoUrl: '',
          streams: [],
          message: 'No matching public directory entry found for this channel.',
        });
        return;
      }

      const streams = (cache.streamsByChannel.get(matchedChannel.id) || []).slice(0, 5);
      res.json({
        found: true,
        tvgId: matchedChannel.id,
        name: matchedChannel.name,
        countryCode: normalizeIsoCountryCode(matchedChannel.country || ''),
        officialWebsiteUrl: safeHttpUrl(matchedChannel.website).slice(0, 512),
        logoUrl: cache.logoByChannel.get(matchedChannel.id) || '',
        streams,
        message:
          streams.length > 0
            ? `Found ${streams.length} public stream candidate(s). Verify each server before enabling.`
            : 'No public direct stream listed — Website Only.',
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Channel stream lookup failed.',
      });
    }
  });

  // In-memory cache + in-flight dedup for auto-resolved playable streams
  const resolvedStreamCache = new Map<string, { expiresAt: number; payload: Record<string, unknown> }>();
  const inFlightResolveMap = new Map<string, Promise<ResolvedChannelProbe>>();
  const RESOLVED_CACHE_MAX_SIZE = 300;
  function setResolvedStreamCache(key: string, entry: { expiresAt: number; payload: Record<string, unknown> }) {
    const now = Date.now();
    if (resolvedStreamCache.size >= RESOLVED_CACHE_MAX_SIZE) {
      for (const [k, v] of resolvedStreamCache) {
        if (now > v.expiresAt) resolvedStreamCache.delete(k);
      }
      while (resolvedStreamCache.size >= RESOLVED_CACHE_MAX_SIZE) {
        const oldestKey = resolvedStreamCache.keys().next().value;
        if (oldestKey === undefined) break;
        resolvedStreamCache.delete(oldestKey);
      }
    }
    resolvedStreamCache.set(key, entry);
  }

  interface ResolvedChannelProbe {
    found: boolean;
    playable: boolean;
    tvgId?: string;
    name?: string;
    countryCode?: string;
    officialWebsiteUrl: string;
    logoUrl: string;
    servers: Array<{
      id: string;
      serverSlot: number;
      serverName: string;
      streamUrl: string;
      protocol: 'HLS' | 'MP4' | 'DASH';
      quality: string;
      priority: number;
      isActive: boolean;
      corsAllowed: boolean;
      lastStatus: 'online';
      lastHttpCode?: number;
      lastLatencyMs: number;
      lastError: string;
      lastCheckedAt: string;
      referer?: string;
    }>;
    corsBlockedCount?: number;
    failedCount?: number;
    message: string;
  }

  type SportBucket = 'cricket' | 'football' | 'tennis' | 'basketball' | 'motorsports' | 'combat' | 'rugby' | 'other';

  const SPORT_SERVER_LABEL: Record<SportBucket, string> = {
    cricket: 'Cricket Server',
    football: 'Football Server',
    tennis: 'Tennis Server',
    basketball: 'Basketball Server',
    motorsports: 'Motorsports Server',
    combat: 'Combat Server',
    rugby: 'Rugby Server',
    other: 'Sports Server',
  };

  function classifySportBucket(input: {
    name: string;
    broadcaster?: string | null;
    website?: string | null;
    country?: string | null;
  }): SportBucket {
    const primaryHay = `${input.name} ${input.broadcaster || ''}`;
    const fullHay = `${primaryHay} ${input.website || ''}`;
    const rules: Array<[SportBucket, RegExp]> = [
      ['cricket', /\b(cricket|willow|t[\s-]?sports|gtv|gazi[\s-]?tv|ptv[\s-]?sports|a[\s-]?sports|geo[\s-]?super|star[\s-]?sports|dd[\s-]?sports|cricket[\s-]?gold)\b/i],
      ['football', /\b(fifa|football|soccer|futebol|futbol|fußball|calcio|bein|la\s?liga|mutv|lfctv|real[\s-]?madrid|barca|barça|chelsea[\s-]?tv|milan|juventus|inter[\s-]?tv|benfica|gol[\s-]?tv|gol|dubai[\s-]?sports?|abu[\s-]?dhabi[\s-]?sports?|sharjah[\s-]?sports?|tnt[\s-]?sports|dazn|10[\s-]?sport|w[\s-]?sport)\b/i],
      ['tennis', /\b(tennis|wimbledon|atp|wta)\b/i],
      ['basketball', /\b(basketball|nba|euroleague|fiba)\b/i],
      ['motorsports', /\b(formula[\s-]?1|f1|motogp|nascar|indycar|rally|red[\s-]?bull|motorsport|racing)\b/i],
      ['combat', /\b(ufc|mma|boxing|fight|combat|wwe|wrestling|aew|martial|kickboxing)\b/i],
      ['rugby', /\b(rugby|nrl|afl)\b/i],
      ['other', /\b(kabaddi|olympic|cycling|golf|hockey|baseball|mlb|nhl|nfl|snooker|darts|badminton|volleyball|handball|athletics|surfing|sailing|poker|esports?)\b/i],
    ];
    for (const [id, rx] of rules) {
      if (rx.test(primaryHay)) return id;
    }
    for (const [id, rx] of rules) {
      if (rx.test(fullHay)) return id;
    }
    const cc = (input.country || '').toUpperCase();
    const isCricketNation = ['BD', 'IN', 'PK', 'LK', 'NP', 'AF', 'AU', 'NZ', 'ZA', 'ZW', 'GB', 'UK', 'WI', 'JM', 'TT', 'BB'].includes(cc);
    if (isCricketNation && /\b(sony[\s-]?sports|sports\s?18|fox[\s-]?sports|sky[\s-]?sports?|supersport|ten[\s-]?sports|m[\s-]?sports|kayo|seven[\s-]?sport|sportsmax|tvnz)\b/i.test(fullHay)) {
      return 'cricket';
    }
    if (/\b(eurosport)\b/i.test(fullHay)) return 'tennis';
    return 'other';
  }

  function isSportChannelRaw(ch: IptvChannelRaw): boolean {
    const cats = (ch.categories || []).map((c) => c.toLowerCase());
    if (cats.includes('sports')) return true;
    return /\b(sport|sports|cricket|football|soccer|tennis|rugby|golf|nba|nfl|mlb|nhl|f1|ufc|mma|kabaddi|racing|espn|bein|supersport|dazn|eurosport|fox[\s-]?sports|sky[\s-]?sports|tnt[\s-]?sports|sony[\s-]?sports|star[\s-]?sports|sports\s?18|sportsmax|willow|fifa)\b/i.test(
      ch.name,
    );
  }

  async function resolveAndProbeChannel(opts: {
    tvgId?: string;
    name: string;
    country?: string;
    fresh?: boolean;
  }): Promise<ResolvedChannelProbe> {
    const tvgIdParam = String(opts.tvgId || '').trim();
    const rawName = String(opts.name || '').trim();
    const nameParam = rawName.toLowerCase();
    const countryParam = normalizeIptvCountryCode(String(opts.country || ''));
    const cacheKey = `${tvgIdParam.toLowerCase()}|${nameParam}|${countryParam}`;

    if (!opts.fresh) {
      const cached = resolvedStreamCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.payload as unknown as ResolvedChannelProbe;
      }
    }

    // Share one upstream probe across concurrent duplicate requests for the same channel
    const inflight = inFlightResolveMap.get(cacheKey);
    if (inflight) return inflight;

    const run = (async (): Promise<ResolvedChannelProbe> => {
    const cache = await loadCatalogCache();

    const normSimple = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const normCompact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
    const NOISE_WORDS = new Set(['tv', 'television', 'channel', 'news', 'hd', 'sd', 'fhd', 'uhd', 'bangladesh', 'bd', 'live']);
    const normCore = (s: string) =>
      normSimple(s)
        .split(' ')
        .filter((w) => w && !NOISE_WORDS.has(w))
        .join('');

    const targetNorm = normSimple(rawName);
    const targetCompact = normCompact(rawName);
    const targetCore = normCore(rawName);

    const scoreMatch = (c: IptvChannelRaw): number => {
      if (tvgIdParam && c.id.toLowerCase() === tvgIdParam.toLowerCase()) return 100;
      const names = [c.name, ...(c.alt_names || [])];
      let best = 0;
      for (const n of names) {
        const ns = normSimple(n);
        const nc = normCompact(n);
        if (targetNorm && ns === targetNorm) best = Math.max(best, 90);
        else if (targetCompact && nc === targetCompact) best = Math.max(best, 85);
        else if (targetCore.length >= 3 && normCore(n) === targetCore) best = Math.max(best, 72);
        else if (targetNorm.length >= 4 && (ns.includes(targetNorm) || (targetCompact.length >= 4 && nc.includes(targetCompact)))) {
          best = Math.max(best, 55);
        }
      }
      return best;
    };

    const findScoredMatches = (respectCountry: boolean): Array<{ channel: IptvChannelRaw; score: number }> => {
      const scored: Array<{ channel: IptvChannelRaw; score: number }> = [];
      for (const c of cache.channels) {
        const cc = (c.country || '').toUpperCase();
        if (respectCountry && countryParam && countryParam !== 'ALL' && countryParam !== 'INT' && countryParam !== 'OTH' && cc !== countryParam) {
          continue;
        }
        const score = scoreMatch(c);
        if (score > 0) scored.push({ channel: c, score });
      }
      scored.sort((a, b) => {
        const hasA = (cache.streamsByChannel.get(a.channel.id) || []).length > 0 ? 1 : 0;
        const hasB = (cache.streamsByChannel.get(b.channel.id) || []).length > 0 ? 1 : 0;
        if (a.score !== b.score) return b.score - a.score;
        return hasB - hasA || (cache.streamsByChannel.get(b.channel.id) || []).length - (cache.streamsByChannel.get(a.channel.id) || []).length;
      });
      return scored.slice(0, 8);
    };

    let matches = findScoredMatches(true);
    const hasAnyStreamInMatches = matches.some((m) => (cache.streamsByChannel.get(m.channel.id) || []).length > 0);
    if (!matches.length || !hasAnyStreamInMatches) {
      const globalMatches = findScoredMatches(false);
      const seenIds = new Set(matches.map((m) => m.channel.id));
      for (const gm of globalMatches) {
        if (!seenIds.has(gm.channel.id)) {
          matches.push(gm);
          seenIds.add(gm.channel.id);
        }
      }
    }

    const matchedChannel = matches[0]?.channel;
    if (!matchedChannel) {
      const payload: ResolvedChannelProbe = {
        found: false,
        playable: false,
        officialWebsiteUrl: '',
        logoUrl: '',
        servers: [],
        message: 'No public direct stream is listed for this channel — Website Only.',
      };
      setResolvedStreamCache(cacheKey, { expiresAt: Date.now() + 5 * 60_000, payload: payload as unknown as Record<string, unknown> });
      return payload;
    }

    const seenUrls = new Set<string>();
    const rawCandidates: DiscoveredStreamCandidate[] = [];
    for (const m of matches) {
      const list = cache.streamsByChannel.get(m.channel.id) || [];
      for (const s of list) {
        if (!s.url.startsWith('https://') && !s.url.startsWith('http://')) continue;
        if (seenUrls.has(s.url)) continue;
        seenUrls.add(s.url);
        rawCandidates.push(s);
        if (rawCandidates.length >= 12) break;
      }
      if (rawCandidates.length >= 12) break;
    }

    rawCandidates.sort((a, b) => {
      const ha = a.url.startsWith('https://') ? 1 : 0;
      const hb = b.url.startsWith('https://') ? 1 : 0;
      return hb - ha;
    });

    const bestWebsite =
      safeHttpUrl(matchedChannel.website).slice(0, 512) ||
      matches.map((m) => safeHttpUrl(m.channel.website).slice(0, 512)).find(Boolean) ||
      '';
    const bestLogo =
      cache.logoByChannel.get(matchedChannel.id) ||
      matches.map((m) => cache.logoByChannel.get(m.channel.id) || '').find(Boolean) ||
      '';

    if (!rawCandidates.length) {
      const payload: ResolvedChannelProbe = {
        found: true,
        playable: false,
        tvgId: matchedChannel.id,
        name: matchedChannel.name,
        countryCode: matchedChannel.country,
        officialWebsiteUrl: bestWebsite,
        logoUrl: bestLogo,
        servers: [],
        message: 'No public direct stream listed — watch via the official broadcaster website.',
      };
      setResolvedStreamCache(cacheKey, { expiresAt: Date.now() + 10 * 60_000, payload: payload as unknown as Record<string, unknown> });
      return payload;
    }

    // Fast parallel probe with shared URL cache + early-return grace window so dead candidates never block fast live servers
    const checks: Array<{ candidate: DiscoveredStreamCandidate; validation: ValidationResult }> = [];
    await new Promise<void>((resolveAll) => {
      let remaining = rawCandidates.length;
      let done = false;
      let graceTimer: ReturnType<typeof setTimeout> | null = null;

      const finish = () => {
        if (done) return;
        done = true;
        if (graceTimer) clearTimeout(graceTimer);
        resolveAll();
      };

      const scheduleEarlyReturn = (isCorsHttps: boolean) => {
        if (done) return;
        if (isCorsHttps) {
          if (graceTimer) clearTimeout(graceTimer);
          graceTimer = setTimeout(finish, 500);
          return;
        }
        if (graceTimer) return;
        // Give direct HTTPS CORS-OK candidates extra time to arrive before returning an HTTP/relay-only server
        graceTimer = setTimeout(finish, 1300);
      };

      for (const st of rawCandidates) {
        const headers = buildSafeHeaders(st.userAgent, st.referer);
        void performCachedStreamCheck(st.url, st.protocol, headers, 2400, Boolean(opts.fresh))
          .then((validation) => {
            if (!done) {
              checks.push({ candidate: st, validation });
              if (validation.valid) {
                const isFastDirect = Boolean(validation.corsAllowed) && st.url.startsWith('https://');
                scheduleEarlyReturn(isFastDirect);
              }
            }
          })
          .catch(() => {
            // ignore unexpected probe error for single candidate
          })
          .finally(() => {
            remaining -= 1;
            if (remaining <= 0) finish();
          });
      }
    });

    const matchedIsSport = isSportChannelRaw(matchedChannel);
    const matchedSportBucket: SportBucket | null = matchedIsSport
      ? classifySportBucket({
          name: matchedChannel.name,
          broadcaster: matchedChannel.network || matchedChannel.owners?.[0],
          website: bestWebsite,
          country: matchedChannel.country,
        })
      : null;
    const serverPrefix = matchedSportBucket ? SPORT_SERVER_LABEL[matchedSportBucket] : 'Server';

    const verified = checks
      .filter((c) => c.validation.valid)
      .sort((a, b) => {
        const scoreA = (a.validation.corsAllowed ? 8 : 0) + (a.candidate.url.startsWith('https://') ? 4 : 0);
        const scoreB = (b.validation.corsAllowed ? 8 : 0) + (b.candidate.url.startsWith('https://') ? 4 : 0);
        return scoreB - scoreA || a.validation.latencyMs - b.validation.latencyMs;
      })
      .slice(0, 5)
      .map((c, idx) => {
        const isHttpOnly = c.candidate.url.startsWith('http://');
        const directPlay = Boolean(c.validation.corsAllowed) && !isHttpOnly;
        return {
          id: `auto_${matchedChannel.id}_s${idx + 1}`,
          serverSlot: idx + 1,
          serverName: `${serverPrefix} ${idx + 1}${directPlay ? '' : ' (Relay)'}`,
          streamUrl: c.candidate.url,
          protocol: (c.validation.detectedProtocol !== 'UNKNOWN' ? c.validation.detectedProtocol : c.candidate.protocol) as 'HLS' | 'MP4' | 'DASH',
          quality: c.candidate.quality || c.validation.qualityVariants?.[0] || 'Auto',
          priority: idx + 1,
          isActive: true,
          corsAllowed: directPlay,
          ...(c.candidate.referer ? { referer: c.candidate.referer } : {}),
          lastStatus: 'online' as const,
          lastHttpCode: c.validation.httpStatus ?? undefined,
          lastLatencyMs: c.validation.latencyMs,
          lastError: '',
          lastCheckedAt: c.validation.checkedAt,
        };
      });

    const corsBlockedCount = verified.filter((v) => !v.corsAllowed).length;
    const firstFail = checks.find((c) => !c.validation.valid)?.validation;
    const payload: ResolvedChannelProbe = {
      found: true,
      playable: verified.length > 0,
      tvgId: matchedChannel.id,
      name: matchedChannel.name,
      countryCode: matchedChannel.country,
      officialWebsiteUrl: bestWebsite,
      logoUrl: bestLogo,
      servers: verified,
      corsBlockedCount,
      failedCount: checks.length - verified.length,
      message:
        verified.length > 0
          ? verified[0].corsAllowed
            ? `Verified ${verified.length} live server(s) ready to play.`
            : `Verified ${verified.length} live server(s) ready via Fast Relay.`
          : firstFail?.message || 'All discovered streams are currently offline or restricted.',
    };
    setResolvedStreamCache(cacheKey, {
      expiresAt: Date.now() + (verified.length > 0 ? 30 : 3) * 60_000,
      payload: payload as unknown as Record<string, unknown>,
    });
    return payload;
    })();

    inFlightResolveMap.set(cacheKey, run);
    try {
      return await run;
    } finally {
      inFlightResolveMap.delete(cacheKey);
    }
  }

  // High-throughput segment rate limiter & tiny manifest cache for /api/stream/proxy
  const proxyRateMap = new Map<string, { count: number; resetAt: number }>();
  const PROXY_RATE_LIMIT_MAX = 600;
  let lastProxyRateCleanup = 0;
  function checkProxyRateLimit(ip: string): boolean {
    const now = Date.now();
    if (now - lastProxyRateCleanup > 60_000 || proxyRateMap.size > 5000) {
      lastProxyRateCleanup = now;
      for (const [k, v] of proxyRateMap) {
        if (now > v.resetAt) proxyRateMap.delete(k);
      }
    }
    const existing = proxyRateMap.get(ip);
    if (!existing || now > existing.resetAt) {
      proxyRateMap.set(ip, { count: 1, resetAt: now + 60_000 });
      return true;
    }
    if (existing.count >= PROXY_RATE_LIMIT_MAX) return false;
    existing.count += 1;
    return true;
  }

  const proxyManifestCache = new Map<string, { expiresAt: number; body: string }>();
  const proxyInFlightManifests = new Map<string, Promise<{ status: number; body: string; contentType?: string }>>();
  function setProxyManifestCache(key: string, body: string) {
    const now = Date.now();
    if (proxyManifestCache.size >= 300) {
      for (const [k, v] of proxyManifestCache) {
        if (now > v.expiresAt) proxyManifestCache.delete(k);
      }
      while (proxyManifestCache.size >= 300) {
        const oldest = proxyManifestCache.keys().next().value;
        if (oldest === undefined) break;
        proxyManifestCache.delete(oldest);
      }
    }
    proxyManifestCache.set(key, { expiresAt: now + 3000, body });
  }

  function makeProxyUrl(absUrl: string, refParam: string): string {
    const base = `/api/stream/proxy?url=${encodeURIComponent(absUrl)}`;
    return refParam ? `${base}&ref=${encodeURIComponent(refParam)}` : base;
  }

  function rewriteM3u8Manifest(manifest: string, baseUrl: string, refParam: string): string {
    const resolveAbs = (raw: string): string | null => {
      try {
        const abs = new URL(raw.trim(), baseUrl);
        if (abs.protocol !== 'http:' && abs.protocol !== 'https:') return null;
        return abs.toString();
      } catch {
        return null;
      }
    };
    return manifest
      .split(/\r?\n/)
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return line;
        if (trimmed.startsWith('#')) {
          return line.replace(/URI="([^"]+)"/gi, (match, uri: string) => {
            const abs = resolveAbs(uri);
            return abs ? `URI="${makeProxyUrl(abs, refParam)}"` : match;
          });
        }
        const abs = resolveAbs(trimmed);
        return abs ? makeProxyUrl(abs, refParam) : line;
      })
      .join('\n');
  }

  async function fetchSafeWithRedirects(
    initialUrl: string,
    headers: Record<string, string>,
    signal: AbortSignal,
    maxRedirects = 3,
  ): Promise<{ response: globalThis.Response; finalUrl: string }> {
    let currentUrl = initialUrl;
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const safeUrl = await assertSafeExternalUrl(currentUrl);
      const upstream = await fetch(safeUrl.toString(), {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal,
      });
      if (upstream.status >= 300 && upstream.status < 400) {
        const loc = upstream.headers.get('location');
        if (!loc || hop === maxRedirects) {
          throw new Error('Too many redirects from stream host.');
        }
        currentUrl = new URL(loc, safeUrl.toString()).toString();
        continue;
      }
      return { response: upstream, finalUrl: safeUrl.toString() };
    }
    throw new Error('Unable to follow stream redirect.');
  }

  // SSRF-hardened HLS / media relay proxy so HTTP-only and no-CORS live TV streams play smoothly in browsers
  app.get('/api/stream/proxy', async (req: Request, res: Response) => {
    const clientIp = req.ip || 'unknown';
    if (!checkProxyRateLimit(clientIp)) {
      res.status(429).send('Rate limit exceeded');
      return;
    }

    const rawUrl = String(req.query.url || '').trim();
    const rawRef = String(req.query.ref || '').trim();
    if (!rawUrl || rawUrl.length > 2048) {
      res.status(400).send('Missing or invalid stream URL');
      return;
    }

    let safeRef = '';
    if (rawRef && rawRef.length <= 512 && /^https?:\/\//i.test(rawRef)) {
      try {
        const parsedRef = await assertSafeExternalUrl(rawRef);
        safeRef = parsedRef.toString();
      } catch {
        safeRef = '';
      }
    }

    const cacheKey = `${rawUrl}|${safeRef}`;
    const isLikelyManifest = /\.m3u8(\?|$)/i.test(rawUrl);
    if (isLikelyManifest) {
      const cached = proxyManifestCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(cached.body);
        return;
      }
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 9_000);
    // Use res 'close' with !res.writableEnded so Express never aborts upstream on completed request body
    res.on('close', () => {
      if (!res.writableEnded) {
        clearTimeout(timeoutId);
        controller.abort();
      }
    });

    try {
      const headers: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept: '*/*',
      };
      if (safeRef) headers['Referer'] = safeRef;
      const rangeHeader = req.headers.range;
      if (typeof rangeHeader === 'string' && /^bytes=\d*-\d*$/i.test(rangeHeader)) {
        headers['Range'] = rangeHeader;
      }

      // Deduplicate concurrent manifest fetches for the same live playlist URL
      if (isLikelyManifest) {
        const existingManifest = proxyInFlightManifests.get(cacheKey);
        if (existingManifest) {
          const shared = await existingManifest;
          clearTimeout(timeoutId);
          res.setHeader('Access-Control-Allow-Origin', '*');
          if (shared.contentType) res.setHeader('Content-Type', shared.contentType);
          res.setHeader('Cache-Control', 'no-store');
          res.status(shared.status).send(shared.body);
          return;
        }
      }

      const { response: upstream, finalUrl } = await fetchSafeWithRedirects(rawUrl, headers, controller.signal);

      if (!upstream.ok && upstream.status !== 206) {
        clearTimeout(timeoutId);
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.status(upstream.status).send(`Upstream HTTP ${upstream.status}`);
        return;
      }

      const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
      const isPlaylist =
        isLikelyManifest ||
        /\.m3u8(\?|$)/i.test(finalUrl) ||
        contentType.includes('mpegurl') ||
        contentType.includes('vnd.apple.mpegurl');

      if (isPlaylist) {
        // Keep timeout active during playlist body read so hanging hosts abort cleanly
        const manifestTask = (async () => {
          const text = await upstream.text();
          if (text.length > 2 * 1024 * 1024) {
            return { status: 502, body: 'Playlist too large' };
          }
          if (text.trimStart().startsWith('#EXTM3U')) {
            const rewritten = rewriteM3u8Manifest(text, finalUrl, safeRef);
            setProxyManifestCache(cacheKey, rewritten);
            return {
              status: 200,
              body: rewritten,
              contentType: 'application/vnd.apple.mpegurl; charset=utf-8',
            };
          }
          return { status: 502, body: 'Upstream did not return a valid HLS playlist' };
        })();
        if (isLikelyManifest) {
          proxyInFlightManifests.set(cacheKey, manifestTask);
        }
        let outcome: { status: number; body: string; contentType?: string };
        try {
          outcome = await manifestTask;
        } finally {
          clearTimeout(timeoutId);
          if (isLikelyManifest) proxyInFlightManifests.delete(cacheKey);
        }
        res.setHeader('Access-Control-Allow-Origin', '*');
        if (outcome.contentType) res.setHeader('Content-Type', outcome.contentType);
        res.setHeader('Cache-Control', 'no-store');
        res.status(outcome.status).send(outcome.body);
        return;
      }

      clearTimeout(timeoutId);

      // Block unexpectedly proxied HTML web pages
      if (contentType.includes('text/html')) {
        res.status(502).send('Upstream returned HTML instead of media stream');
        return;
      }

      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'no-store');
      if (contentType) res.setHeader('Content-Type', contentType);
      const contentLen = upstream.headers.get('content-length');
      if (contentLen && /^\d+$/.test(contentLen)) res.setHeader('Content-Length', contentLen);
      const contentRange = upstream.headers.get('content-range');
      if (contentRange) res.setHeader('Content-Range', contentRange);
      res.status(upstream.status);

      if (!upstream.body) {
        res.end();
        return;
      }
      const nodeStream = Readable.fromWeb(upstream.body as unknown as import('node:stream/web').ReadableStream);
      nodeStream.on('error', () => {
        if (!res.headersSent) res.status(502).end();
        else res.destroy();
      });
      nodeStream.pipe(res);
    } catch (err) {
      clearTimeout(timeoutId);
      if (controller.signal.aborted && req.destroyed) return;
      const msg = err instanceof Error ? err.message : 'Stream relay failed';
      if (!res.headersSent) {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.status(msg.startsWith('Blocked') || msg.startsWith('Invalid') ? 403 : 502).send(msg);
      }
    }
  });

  // Auto-resolve & verify live playable public streams when a user taps a channel card
  app.get('/api/catalog/resolve-playable', async (req: Request, res: Response) => {
    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(clientIp)) {
      res.status(429).json({
        found: false,
        playable: false,
        servers: [],
        message: 'Too many stream lookup requests. Please wait a moment and retry.',
      });
      return;
    }

    try {
      const payload = await resolveAndProbeChannel({
        tvgId: String(req.query.tvgId || ''),
        name: String(req.query.name || ''),
        country: String(req.query.country || ''),
        fresh: req.query.fresh === '1',
      });
      res.json(payload);
    } catch (err) {
      res.status(502).json({
        found: false,
        playable: false,
        servers: [],
        message: err instanceof Error ? err.message : 'Unable to resolve stream right now.',
      });
    }
  });

  // Curated working alternatives & channel-name hints for the AI Support & Auto-Repair Assistant
  const KNOWN_CHANNEL_ALIASES: Array<{ match: RegExp; name: string; country: string; slug: string; category: string }> = [
    { match: /\bbtv\b|বিটিভি/i, name: 'BTV', country: 'BD', slug: 'btv', category: 'general' },
    { match: /news\s*24|নিউজ\s*২?৪/i, name: 'News24', country: 'BD', slug: 'news24', category: 'news' },
    { match: /boishakhi|বৈশাখী/i, name: 'Boishakhi TV', country: 'BD', slug: 'boishakhi-tv', category: 'entertainment' },
    { match: /somoy|সময়|সময়/i, name: 'Somoy TV', country: 'BD', slug: 'somoy-tv', category: 'news' },
    { match: /jamuna|যমুনা/i, name: 'Jamuna TV', country: 'BD', slug: 'jamuna-tv', category: 'news' },
    { match: /ekattor|একাত্তর/i, name: 'Ekattor TV', country: 'BD', slug: 'ekattor-tv', category: 'news' },
    { match: /independent\s*tv|ইন্ডিপেন্ডেন্ট/i, name: 'Independent TV', country: 'BD', slug: 'independent-tv', category: 'news' },
    { match: /channel\s*24|চ্যানেল\s*২৪/i, name: 'Channel 24', country: 'BD', slug: 'channel-24', category: 'news' },
    { match: /ntv|এনটিভি/i, name: 'NTV', country: 'BD', slug: 'ntv', category: 'entertainment' },
    { match: /rtv|আরটিভি/i, name: 'RTV', country: 'BD', slug: 'rtv', category: 'entertainment' },
    { match: /maasranga|মাছরাঙা/i, name: 'Maasranga TV', country: 'BD', slug: 'maasranga-tv', category: 'entertainment' },
    { match: /star\s*jalsha|স্টার\s*জলসা|jalsha\s*movies|জলসা/i, name: 'Star Jalsha', country: 'IN', slug: 'star-jalsha', category: 'bengali' },
    { match: /zee\s*bangla|জি\s*বাংলা/i, name: 'Zee Bangla', country: 'IN', slug: 'zee-bangla', category: 'bengali' },
    { match: /colors\s*bangla|কালার্স\s*বাংলা/i, name: 'Colors Bangla', country: 'IN', slug: 'colors-bangla', category: 'bengali' },
    { match: /aakaash|akash\s*aath|আকাশ\s*আট/i, name: 'Aakaash Aath', country: 'IN', slug: 'aakaash-aath', category: 'bengali' },
    { match: /sony\s*aath|সনি\s*আট/i, name: 'Sony Aath', country: 'IN', slug: 'sony-aath', category: 'bengali' },
    { match: /rupasi|রূপসী\s*বাংলা/i, name: 'Rupasi Bangla', country: 'IN', slug: 'rupasi-bangla', category: 'bengali' },
    { match: /sangeet\s*bangla|সংগীত\s*বাংলা/i, name: 'Sangeet Bangla', country: 'IN', slug: 'sangeet-bangla', category: 'bengali' },
    { match: /goldmines|গোল্ডমাইনস/i, name: 'Goldmines', country: 'IN', slug: 'goldmines', category: 'movies' },
    { match: /b4u\s*movies|b4u\s*kadak|বি৪ইউ/i, name: 'B4U Movies', country: 'IN', slug: 'b4u-movies', category: 'movies' },
    { match: /sony\s*max|সনি\s*ম্যাক্স/i, name: 'Sony Max', country: 'IN', slug: 'sony-max', category: 'movies' },
    { match: /zee\s*cinema|জি\s*সিনেমা/i, name: 'Zee Cinema', country: 'IN', slug: 'zee-cinema', category: 'movies' },
    { match: /rongeen|রঙিন/i, name: 'Rongeen TV', country: 'IN', slug: 'rongeen-tv', category: 'kids' },
    { match: /nickelodeon|নিকিলোডিয়ান|নিক্লেডিয়ান|\bnick\b/i, name: 'Nickelodeon', country: 'IN', slug: 'nickelodeon-india-bengali', category: 'kids' },
    { match: /cartoon\s*network|কার্টুন/i, name: 'Cartoon Network', country: 'IN', slug: 'cartoon-network', category: 'kids' },
    { match: /t\s*sports|টি\s*স্পোর্টস/i, name: 'T Sports', country: 'BD', slug: 't-sports', category: 'sports' },
    { match: /star\s*sports|স্টার\s*স্পোর্টস/i, name: 'Star Sports', country: 'IN', slug: 'star-sports', category: 'sports' },
    { match: /ptv\s*sports/i, name: 'PTV Sports', country: 'PK', slug: 'ptv-sports', category: 'sports' },
    { match: /dd\s*sports|ডিডি\s*স্পোর্টস/i, name: 'DD Sports', country: 'IN', slug: 'dd-sports', category: 'sports' },
    { match: /fifa\+|\bfifa\s*plus\b|ফিফা/i, name: 'FIFA+', country: 'GB', slug: 'fifa-plus', category: 'sports' },
    { match: /bein\s*sports\s*xtra|bein\s*xtra/i, name: 'beIN SPORTS XTRA', country: 'US', slug: 'bein-sports-xtra', category: 'sports' },
    { match: /tennis\s*channel|টেনিস/i, name: 'Tennis Channel', country: 'US', slug: 'tennis-channel', category: 'sports' },
    { match: /nba\s*tv|এনবিএ|বাস্কেটবল/i, name: 'NBA TV', country: 'US', slug: 'nba-tv', category: 'sports' },
    { match: /eurosport|ইউরোস্পোর্ট/i, name: 'Eurosport 1', country: 'FR', slug: 'eurosport-1', category: 'sports' },
    { match: /sportsgrid/i, name: 'SportsGrid', country: 'US', slug: 'sportsgrid', category: 'sports' },
    { match: /trace\s*sport/i, name: 'Trace Sport Stars', country: 'FR', slug: 'trace-sport-stars', category: 'sports' },
    { match: /willow|উইলো/i, name: 'Willow Sports', country: 'US', slug: 'willow-sports', category: 'sports' },
    { match: /red\s*bull\s*tv|রেড\s*বুল/i, name: 'Red Bull TV', country: '', slug: 'red-bull-tv', category: 'sports' },
    { match: /cricket\s*gold|ক্রিকেট\s*গোল্ড/i, name: 'Cricket Gold', country: 'AU', slug: 'cricket-gold', category: 'sports' },
    { match: /fox\s*sports\s*news|ফক্স\s*স্পোর্টস/i, name: 'Fox Sports News', country: 'AU', slug: 'fox-sports-news', category: 'sports' },
    { match: /a\s*sports|এ\s*স্পোর্টস/i, name: 'A Sports', country: 'PK', slug: 'a-sports', category: 'sports' },
    { match: /ten\s*sports|টেন\s*স্পোর্টস/i, name: 'Ten Sports Pakistan', country: 'PK', slug: 'ten-sports-pakistan', category: 'sports' },
    { match: /m\s*sports/i, name: 'M Sports', country: 'PK', slug: 'm-sports', category: 'sports' },
    { match: /eurovision\s*sport/i, name: 'Eurovision Sport', country: 'GB', slug: 'eurovision-sport', category: 'sports' },
    { match: /w[\s-]*sport/i, name: 'W-Sport', country: 'ZA', slug: 'w-sport', category: 'sports' },
    { match: /kabaddi|কাবাডি/i, name: 'Kabaddi 24x7', country: 'IN', slug: 'kabaddi-24x7', category: 'sports' },
  ];

  const VERIFIED_ALTERNATIVES_BY_CAT: Record<string, Array<{ id: string; name: string; note: string }>> = {
    news: [
      { id: 'btv', name: 'BTV', note: 'Live Bangladesh TV' },
      { id: 'republic-bangla', name: 'Republic Bangla', note: 'Live Kolkata Bengali News' },
      { id: 'zee-24-ghanta', name: 'Zee 24 Ghanta', note: 'Live Kolkata Bengali News' },
    ],
    bengali: [
      { id: 'rupasi-bangla', name: 'Rupasi Bangla', note: 'Live Kolkata Entertainment' },
      { id: 'aakaash-aath', name: 'Aakaash Aath', note: 'Live Kolkata Family TV' },
      { id: 'enterr-10-bangla', name: 'Enterr 10 Bangla', note: 'Live Bengali Entertainment' },
    ],
    entertainment: [
      { id: 'rupasi-bangla', name: 'Rupasi Bangla', note: 'Live Bengali Entertainment' },
      { id: 'aakaash-aath', name: 'Aakaash Aath', note: 'Live Kolkata Entertainment' },
      { id: 'sony-aath', name: 'Sony Aath', note: 'Live Bengali Shows & Comedy' },
    ],
    movies: [
      { id: 'b4u-movies', name: 'B4U Movies', note: 'Live Bollywood Movies' },
      { id: 'rupasi-bangla', name: 'Rupasi Bangla', note: 'Live Bengali Entertainment' },
      { id: 'aakaash-aath', name: 'Aakaash Aath', note: 'Live Kolkata Family TV' },
    ],
    kids: [
      { id: 'rongeen-tv', name: 'Rongeen TV', note: 'Live Bengali Kids Cartoon' },
      { id: 'nickelodeon-global', name: 'Nickelodeon', note: 'Live International Nick' },
      { id: 'discovery-kids', name: 'Discovery Kids', note: 'Live Indian Cartoon' },
    ],
    sports: [
      { id: 'dd-sports', name: 'DD Sports', note: 'Live Cricket & Multi-Sport (Fast, CORS OK)' },
      { id: 'a-sports', name: 'A Sports', note: 'Live Cricket & Sports (CORS OK)' },
      { id: 'ten-sports-pakistan', name: 'Ten Sports Pakistan', note: 'Live Cricket & Sports (CORS OK)' },
      { id: 'ptv-sports', name: 'PTV Sports', note: 'Live International Cricket (CORS OK)' },
      { id: 'fifa-plus', name: 'FIFA+', note: 'Live Football (CORS OK)' },
      { id: 'cricket-gold', name: 'Cricket Gold', note: 'Live Australia Cricket (CORS OK)' },
    ],
    general: [
      { id: 'btv', name: 'BTV', note: 'Live Bangladesh TV' },
      { id: 'rupasi-bangla', name: 'Rupasi Bangla', note: 'Live Kolkata Bengali TV' },
      { id: 'news24', name: 'News24', note: 'Live Bangladesh News' },
    ],
  };

  // Lazily initialized server-side Gemini client
  const geminiApiKey = process.env.GEMINI_API_KEY;
  const geminiClient = geminiApiKey
    ? new GoogleGenAI({
        apiKey: geminiApiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      })
    : null;

  // Real AI Support & Auto-Repair endpoint (never exposes API keys or admin secrets)
  app.post('/api/ai/support', async (req: Request, res: Response) => {
    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(clientIp)) {
      res.status(429).json({
        error: 'অনেকগুলো মেসেজ পাঠানো হয়েছে। অনুগ্রহ করে একটু পর আবার চেষ্টা করুন।',
      });
      return;
    }

    try {
      const body = (req.body || {}) as {
        message?: string;
        forceFresh?: boolean;
        fastProbe?: boolean;
        history?: Array<{ role?: string; text?: string }>;
        currentChannel?: { id?: string; name?: string; countryCode?: string; categoryId?: string };
      };
      const userMessage = String(body.message || '').trim().slice(0, 800);
      if (!userMessage) {
        res.status(400).json({ error: 'অনুগ্রহ করে আপনার সমস্যাটি লিখে পাঠান।' });
        return;
      }

      const historySlice = Array.isArray(body.history)
        ? body.history
            .filter((h) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.text === 'string' && h.text.trim())
            .slice(-6)
            .map((h) => `${h.role === 'user' ? 'User' : 'Assistant'}: ${h.text!.trim().slice(0, 400)}`)
        : [];

      // 1) Detect if user is mentioning a specific channel OR currently watching a broken channel
      const matchedAlias = KNOWN_CHANNEL_ALIASES.find((a) => a.match.test(userMessage));
      const asksAboutPlayback =
        /(চলছে না|চলতেছে না|চলে না|আটকে|লোড|বাফার|বন্ধ|দেখা যায় না|দেখতে পারছি না|খুঁজে|ঠিক|ফিক্স|error|offline|not working|buffering|slow|fix|repair|play|stream)/i.test(
          userMessage,
        );

      let probeTarget: { name: string; country: string; slug: string; category: string } | null = null;
      if (matchedAlias) {
        probeTarget = matchedAlias;
      } else if (asksAboutPlayback && body.currentChannel?.name) {
        probeTarget = {
          name: String(body.currentChannel.name).slice(0, 80),
          country: String(body.currentChannel.countryCode || '').slice(0, 8),
          slug: String(body.currentChannel.id || '').slice(0, 80),
          category: String(body.currentChannel.categoryId || 'general').toLowerCase(),
        };
      }

      let repairedChannel: {
        id: string;
        name: string;
        liveCount: number;
        bestQuality: string;
        corsAllowed: boolean;
        officialWebsiteUrl: string;
        message: string;
      } | null = null;
      let repairedServers: Array<{
        id: string;
        serverSlot: number;
        serverName: string;
        streamUrl: string;
        protocol: 'HLS' | 'MP4' | 'DASH';
        quality: string;
        priority: number;
        isActive: boolean;
        corsAllowed?: boolean;
        lastStatus: 'online' | 'offline' | 'drm_protected' | 'error';
        lastHttpCode?: number;
        lastLatencyMs?: number;
        lastError?: string;
        lastCheckedAt?: string;
      }> = [];
      let alternatives: Array<{ id: string; name: string; note: string }> = [];
      let diagnosticSummary = 'No specific channel probe was triggered for this message.';

      if (probeTarget) {
        const probe = await resolveAndProbeChannel({
          name: probeTarget.name,
          country: probeTarget.country,
          fresh: Boolean(body.forceFresh),
        });

        const bestSrv = probe.servers[0];
        repairedServers = probe.servers;
        repairedChannel = {
          id: probeTarget.slug || (probe.tvgId || probeTarget.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')),
          name: probe.name || probeTarget.name,
          liveCount: probe.servers.length,
          bestQuality: bestSrv?.quality || 'Auto',
          corsAllowed: Boolean(bestSrv?.corsAllowed),
          officialWebsiteUrl: probe.officialWebsiteUrl || '',
          message: probe.message,
        };

        if (probe.servers.length === 0 || !bestSrv?.corsAllowed) {
          const catKey = VERIFIED_ALTERNATIVES_BY_CAT[probeTarget.category] ? probeTarget.category : 'general';
          alternatives = VERIFIED_ALTERNATIVES_BY_CAT[catKey].filter((a) => a.id !== probeTarget!.slug);
        }

        diagnosticSummary = JSON.stringify({
          channelChecked: probeTarget.name,
          foundInCatalog: probe.found,
          livePlayableServersFound: probe.servers.length,
          browserCorsCompatible: Boolean(bestSrv?.corsAllowed),
          bestServerLatencyMs: bestSrv?.lastLatencyMs ?? null,
          officialWebsiteUrl: probe.officialWebsiteUrl || null,
          probeMessage: probe.message,
          recommendedWorkingAlternatives: alternatives.map((a) => `${a.name} (${a.note})`),
        });
      }

      // 2) Add deterministic helpful quick actions based on message intent
      const quickActions: Array<{ label: string; to: string }> = [];
      if (/(খেলা|ম্যাচ|ক্রিকেট|ফুটবল|স্পোর্টস|sports|match|live|cricket|football|fifa|tennis|nba)/i.test(userMessage)) {
        quickActions.push({ label: 'Open Live Sports', to: '/sports' });
      }
      if (/(ডাউনলোড|download|install|ইনস্টল|tv|টিভি|apk|এপিকে|m3u)/i.test(userMessage)) {
        quickActions.push({ label: 'Open Download & TV Hub', to: '/download' });
      }
      if (/(মুভি|movie|cinema|সিনেমা)/i.test(userMessage)) {
        quickActions.push({ label: 'Browse Movies', to: '/?category=movies' });
      }
      if (/(কার্টুন|cartoon|kids|বাচ্চা|নিক)/i.test(userMessage)) {
        quickActions.push({ label: 'Browse Kids & Cartoons', to: '/?category=kids' });
      }

      // 3) Call Gemini via Interactions API (stateless, store: false)
      const systemInstruction = `You are the official SSM TV Smart Support & Auto-Repair Assistant inside the SSM TV live TV web app.
Rules:
1. Reply in the EXACT same language the user uses (if Bengali, reply in clear, warm, simple Bengali; if Banglish or English, match it).
2. Keep replies short, practical, and easy to understand on a phone screen (2-5 short sentences or up to 3 compact bullet points).
3. You receive REAL live server diagnostic results below ("Live channel diagnostic"). TRUST those exact numbers:
   - If livePlayableServersFound > 0 and browserCorsCompatible is true: celebrate briefly that you checked the channel right now and found live working server(s), and tell the user to tap the Watch button right below to play it.
   - If livePlayableServersFound > 0 and browserCorsCompatible is false: honestly note the broadcaster blocks browser CORS so it plays best in the TV/IPTV M3U player (VLC/TiviMate) on /download.
   - If livePlayableServersFound === 0: honestly explain that this channel currently has no free public stream (paid/offline/restricted), NEVER claim it is fixed or invent a link, and suggest the listed working alternatives from recommendedWorkingAlternatives.
4. Built-in troubleshooting facts you know:
   - Slow/buffering video: Tap the Quality button at the top-right of the video player and choose "Auto" (starts fastest) or 360p/480p.
   - No sound: Tap "Tap for Sound" at the top of the player or the Mute icon.
   - Install on phone: Open the shared download link directly in Chrome (not inside preview frames), tap ⋮ menu → "Install app / Add to Home screen".
   - Smart TV / Android TV: Open /download and download "ssm-tv-live.m3u" or copy the TV Playlist Link into VLC, TiviMate, OTT Navigator, or Kodi.
   - App currently cannot compile a direct .apk inside the preview cloud; never promise a fake APK file.
5. Never expose admin credentials, private emails, API keys, or internal server code.`;

      const promptInput = [
        historySlice.length ? `Recent conversation:\n${historySlice.join('\n')}` : '',
        `Live channel diagnostic (real-time probe):\n${diagnosticSummary}`,
        `User message:\n${userMessage}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      // Build an instant, honest fallback reply from real probe data (never invents URLs or waits endlessly)
      const isBangla = /[\u0980-\u09FF]/.test(userMessage) || !/[a-zA-Z]{4,}/.test(userMessage);
      const buildFastFallbackReply = (): string => {
        if (repairedChannel) {
          const latencyNote =
            repairedServers[0]?.lastLatencyMs && repairedServers[0].lastLatencyMs > 0
              ? ` (${Math.round(repairedServers[0].lastLatencyMs)}ms)`
              : '';
          if (repairedChannel.liveCount > 0 && repairedChannel.corsAllowed) {
            return isBangla
              ? `**${repairedChannel.name}** চেক করা হয়েছে — এখন **${repairedChannel.liveCount}টি চালু সার্ভার** পাওয়া গেছে${latencyNote}। নিচের বাটনে ট্যাপ করে সাথে সাথে দেখুন; বাফার হলে কোয়ালিটি **Auto** বা **360p** দিন।`
              : `Checked **${repairedChannel.name}** — found **${repairedChannel.liveCount} live server(s)**${latencyNote}. Tap Watch below to play immediately.`;
          }
          if (repairedChannel.liveCount > 0 && !repairedChannel.corsAllowed) {
            return isBangla
              ? `**${repairedChannel.name}**-এর স্ট্রিম পাওয়া গেছে, তবে ব্রডকাস্টার ব্রাউজার প্লেব্যাক ব্লক করে রেখেছে। নিচের চালু বিকল্প চ্যানেল দেখুন অথবা **/download** থেকে TV M3U লিংক নিয়ে VLC/TiviMate-এ চালান।`
              : `**${repairedChannel.name}** has a live stream, but its broadcaster blocks browser playback. Try a verified alternative below or open **/download** for the TV M3U link.`;
          }
          const altNames = alternatives.slice(0, 3).map((a) => `**${a.name}**`).join(', ');
          return isBangla
            ? `**${repairedChannel.name}**-এর কোনো ফ্রি পাবলিক লাইভ স্ট্রিম এই মুহূর্তে চালু নেই (পেইড/DRM অথবা ব্রডকাস্টার থেকে বন্ধ)।${altNames ? ` এখন চালু বিকল্প চ্যানেল: ${altNames} — নিচ থেকে ১-ট্যাপে দেখুন।` : ''}`
            : `**${repairedChannel.name}** currently has no free public live stream (paid/DRM or offline at broadcaster).${altNames ? ` Working alternatives right now: ${altNames}.` : ''}`;
        }
        return isBangla
          ? 'লাইভ খেলা দেখতে **Live** ট্যাবে গিয়ে যেকোনো ম্যাচে ১-ট্যাপ করুন — চালু পাবলিক স্পোর্টস চ্যানেল (যেমন **DD Sports**, **A Sports**, **PTV Sports**) সাথে সাথে চলবে। ভিডিও আটকালে প্লেয়ারের উপরে **Auto** বা **360p** সিলেক্ট করুন।'
          : 'Tap any match in the **Live** tab to open a verified live public sports channel (**DD Sports**, **A Sports**, **PTV Sports**). If video buffers, select **Auto** or **360p** inside the player.';
      };

      const isFastPlaybackCheck = Boolean(
        probeTarget && (body.fastProbe || asksAboutPlayback || userMessage.length < 60),
      );

      let replyText = '';
      if (!isFastPlaybackCheck && geminiClient) {
        try {
          const timeoutPromise = new Promise<null>((resolve) => {
            const t = setTimeout(() => resolve(null), 4500);
            t.unref?.();
          });
          const aiPromise = geminiClient.interactions
            .create({
              model: 'gemini-helium',
              input: promptInput,
              system_instruction: systemInstruction,
              generation_config: { thinking_level: 'low' },
              store: false,
            })
            .catch(() => null);

          const interaction = await Promise.race([aiPromise, timeoutPromise]);
          replyText = interaction?.output_text?.trim() || '';
        } catch {
          replyText = '';
        }
      }

      if (!replyText) {
        replyText = buildFastFallbackReply();
      }

      res.json({
        reply: replyText,
        repairedChannel,
        repairedServers,
        alternatives,
        quickActions,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI support request failed.';
      res.status(502).json({
        error: `AI সাপোর্ট এখন সাড়া দিতে পারছে না: ${msg}`,
      });
    }
  });

  // Real Admin System & API Health Endpoint
  app.get('/api/admin/system-status', async (_req: Request, res: Response) => {
    const startMs = Date.now();
    try {
      const mem = process.memoryUsage();
      const cache = await loadCatalogCache();
      res.set('Cache-Control', 'no-store');
      res.json({
        ok: true,
        serverTime: new Date().toISOString(),
        uptimeSec: Math.round(process.uptime()),
        memoryMb: Math.round(mem.rss / 1024 / 1024),
        heapUsedMb: Math.round(mem.heapUsed / 1024 / 1024),
        responseMs: Date.now() - startMs,
        apis: {
          catalog: {
            status: 'online',
            totalChannels: cache.channels.length,
            totalStreamsIndexed: cache.totalStreamsIndexed,
            fetchedAt: new Date(cache.fetchedAt).toISOString(),
          },
          streamProxy: {
            status: 'online',
            cachedManifests: proxyManifestCache.size,
          },
          aiAssistant: {
            status: geminiClient ? 'online' : 'unconfigured',
            model: geminiClient ? 'gemini-helium' : null,
          },
          sportsScores: {
            status: 'online',
          },
        },
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'System status check failed.',
        responseMs: Date.now() - startMs,
      });
    }
  });

  // Real AI Channel Assistant Discovery + Live Probe (NEVER invents stream URLs)
  app.post('/api/admin/ai-discover-channels', async (req: Request, res: Response) => {
    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(clientIp)) {
      res.status(429).json({ error: 'Too many discovery requests. Please wait a moment.' });
      return;
    }

    try {
      const body = (req.body || {}) as {
        region?: string;
        category?: string;
        query?: string;
        existingNames?: string[];
        existingIds?: string[];
        maxResults?: number;
      };

      const regionKey = String(body.region || 'bangladesh').toLowerCase().trim();
      const catKey = String(body.category || 'all').toLowerCase().trim();
      const freeQuery = String(body.query || '').toLowerCase().trim().slice(0, 100);
      const maxResults = Math.min(18, Math.max(4, Number(body.maxResults) || 12));

      const existingNameSet = new Set(
        (Array.isArray(body.existingNames) ? body.existingNames : [])
          .map((n) => String(n || '').toLowerCase().trim())
          .filter(Boolean),
      );
      const existingIdSet = new Set(
        (Array.isArray(body.existingIds) ? body.existingIds : [])
          .map((id) => String(id || '').toLowerCase().trim())
          .filter(Boolean),
      );

      const REGION_MAP: Record<string, { label: string; codes: string[]; kw?: string }> = {
        bangladesh: { label: 'Bangladesh', codes: ['BD'] },
        india: { label: 'India', codes: ['IN'] },
        kolkata: { label: 'India / Kolkata (Bengali)', codes: ['IN'], kw: 'bengali' },
        pakistan: { label: 'Pakistan', codes: ['PK'] },
        'sri-lanka': { label: 'Sri Lanka', codes: ['LK'] },
        australia: { label: 'Australia', codes: ['AU'] },
        'south-africa': { label: 'South Africa', codes: ['ZA'] },
        england: { label: 'England / UK', codes: ['GB', 'UK'] },
        'new-zealand': { label: 'New Zealand', codes: ['NZ'] },
        'west-indies': { label: 'West Indies / Caribbean', codes: ['JM', 'TT', 'BB', 'GY', 'BS', 'LC', 'AG'] },
        international: { label: 'International', codes: ['US', 'CA', 'QA', 'AE', 'DE', 'FR', 'TR', 'SG', 'MY', 'INT'] },
        all: { label: 'All Target Regions', codes: ['BD', 'IN', 'PK', 'LK', 'AU', 'ZA', 'GB', 'UK', 'NZ', 'JM', 'TT', 'US', 'QA', 'AE'] },
      };

      const regionDef = REGION_MAP[regionKey] || REGION_MAP.bangladesh;
      const codeSet = new Set(regionDef.codes.map((c) => normalizeIsoCountryCode(c)));

      const CAT_MAPPING: Record<string, { iptvCats: string[]; appCatId: string; appCatName: string; kw?: RegExp }> = {
        sports: { iptvCats: ['sports'], appCatId: 'sports', appCatName: 'Sports', kw: /sport|cricket|football|soccer|ten|star sports|ptv sports|t sports/i },
        news: { iptvCats: ['news'], appCatId: 'news', appCatName: 'News', kw: /news|somoy|jamuna|ekattor|independent|dbc|24|geo|ary|aaj tak|ndtv|bbc|cnn|jazeera/i },
        movies: { iptvCats: ['movies'], appCatId: 'movies', appCatName: 'Movies', kw: /movie|cinema|film|flix|plex|zee cinema|star gold/i },
        kids: { iptvCats: ['kids', 'animation'], appCatId: 'kids', appCatName: 'Kids', kw: /kid|cartoon|nick|disney|toon|anime|junior|baby/i },
        entertainment: { iptvCats: ['entertainment', 'general'], appCatId: 'entertainment', appCatName: 'Entertainment' },
      };

      const cache = await loadCatalogCache();

      // 1) Optional Gemini metadata-only suggestions (NEVER asks for URLs!)
      let aiSuggestions: Array<{ name: string; countryCode: string; category: string; language: string }> = [];
      let aiUsed = false;
      if (geminiClient) {
        try {
          const sampleExisting = Array.from(existingNameSet).slice(0, 40).join(', ');
          const aiPrompt = `Identify up to 8 popular legitimate TV broadcasters from ${regionDef.label} (category: ${catKey === 'all' ? 'Sports, News, Movies, Cartoon/Kids, Entertainment' : catKey}${freeQuery ? `, focus: "${freeQuery}"` : ''}) that are NOT already in this list: [${sampleExisting}].
STRICT RULES:
- Return ONLY channel metadata (name, 2-letter ISO countryCode, category from [sports, news, movies, kids, entertainment], language).
- NEVER invent, guess, or include any stream URL or website URL.`;

          const interaction = await geminiClient.interactions.create({
            model: 'gemini-helium',
            input: aiPrompt,
            system_instruction: 'Return accurate broadcaster metadata as JSON only. Never include URLs.',
            generation_config: { thinking_level: 'low' },
            store: false,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    name: { type: 'string' },
                    countryCode: { type: 'string' },
                    category: { type: 'string' },
                    language: { type: 'string' },
                  },
                  required: ['name', 'countryCode', 'category', 'language'],
                },
              },
            },
          });
          const rawJson = interaction.output_text?.trim();
          if (rawJson) {
            const parsed = JSON.parse(rawJson) as unknown;
            if (Array.isArray(parsed)) {
              aiSuggestions = parsed
                .filter((x): x is { name: string; countryCode: string; category: string; language: string } =>
                  Boolean(x && typeof x === 'object' && typeof (x as { name?: unknown }).name === 'string'),
                )
                .slice(0, 8);
              aiUsed = aiSuggestions.length > 0;
            }
          }
        } catch {
          // Graceful fallback to pure IPTV-org index if Gemini temporarily unavailable
        }
      }

      const normalizeCat = (rawCats: string[]): { id: string; name: string } => {
        const lower = rawCats.map((c) => c.toLowerCase());
        if (lower.includes('sports')) return { id: 'sports', name: 'Sports' };
        if (lower.includes('news') || lower.includes('business')) return { id: 'news', name: 'News' };
        if (lower.includes('movies')) return { id: 'movies', name: 'Movies' };
        if (lower.includes('kids') || lower.includes('animation')) return { id: 'kids', name: 'Kids' };
        if (lower.includes('documentary') || lower.includes('science')) return { id: 'documentary', name: 'Documentary' };
        if (lower.includes('music')) return { id: 'music', name: 'Music' };
        if (lower.includes('religious')) return { id: 'islamic', name: 'Islamic' };
        if (lower.includes('education')) return { id: 'educational', name: 'Educational' };
        return { id: 'entertainment', name: 'Entertainment' };
      };

      const slugify = (s: string) =>
        s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'channel';

      // 2) Gather matching REAL entries from IPTV-org index (never duplicating existing DB entries)
      const isDuplicate = (name: string, id: string) => {
        const normName = name.toLowerCase().trim();
        return existingNameSet.has(normName) || existingIdSet.has(id.toLowerCase());
      };

      const poolWithStreams: typeof cache.channels = [];
      const poolWithoutStreams: typeof cache.channels = [];

      const activeCatDef = catKey !== 'all' ? CAT_MAPPING[catKey] : null;
      const aiNameSet = new Set(aiSuggestions.map((s) => s.name.toLowerCase().trim()));

      for (const ch of cache.channels) {
        const cc = normalizeIsoCountryCode(ch.country || '');
        if (!codeSet.has(cc)) continue;
        const idCandidate = slugify(`${ch.name}-${cc}`);
        if (isDuplicate(ch.name, idCandidate) || isDuplicate(ch.name, ch.id)) continue;

        const cats = (ch.categories || []).map((c) => c.toLowerCase());
        const hay = `${ch.name} ${(ch.alt_names || []).join(' ')} ${cats.join(' ')}`.toLowerCase();

        if (regionDef.kw && !hay.includes(regionDef.kw) && !hay.includes('bangla') && !hay.includes('kolkata') && !hay.includes('jalsha')) {
          continue;
        }
        if (freeQuery && !hay.includes(freeQuery)) continue;
        if (activeCatDef) {
          const catMatch = cats.some((c) => activeCatDef.iptvCats.includes(c));
          const kwMatch = activeCatDef.kw ? activeCatDef.kw.test(hay) : false;
          if (!catMatch && !kwMatch) continue;
        }

        const cands = cache.streamsByChannel.get(ch.id) || [];
        if (cands.length > 0) poolWithStreams.push(ch);
        else if (aiNameSet.has(ch.name.toLowerCase().trim())) poolWithoutStreams.push(ch);
      }

      // Rank stream-backed channels first, prioritizing Gemini-suggested popular broadcasters
      poolWithStreams.sort((a, b) => {
        const aiA = aiNameSet.has(a.name.toLowerCase().trim()) ? 100 : 0;
        const aiB = aiNameSet.has(b.name.toLowerCase().trim()) ? 100 : 0;
        const logoA = cache.logoByChannel.get(a.id) ? 5 : 0;
        const logoB = cache.logoByChannel.get(b.id) ? 5 : 0;
        const cntA = (cache.streamsByChannel.get(a.id) || []).length;
        const cntB = (cache.streamsByChannel.get(b.id) || []).length;
        return aiB + logoB + cntB - (aiA + logoA + cntA);
      });

      const selectedToProbe = poolWithStreams.slice(0, maxResults);

      // 3) Live-probe every candidate's REAL public URLs in small batches (never mark dead URLs online!)
      type DiscoveredCandidate = {
        id: string;
        name: string;
        countryCode: string;
        countryName: string;
        categoryId: string;
        categoryName: string;
        language: string;
        logoUrl: string;
        officialWebsiteUrl: string;
        source: 'iptv-org' | 'ai-metadata';
        checkStatus: 'verified_live' | 'missing_url' | 'offline';
        latencyMs: number | null;
        message: string;
        servers: Array<{
          serverSlot: number;
          serverName: string;
          streamUrl: string;
          protocol: 'HLS' | 'MP4' | 'DASH';
          quality: string;
          corsAllowed?: boolean;
          lastHttpCode?: number;
          lastLatencyMs?: number;
        }>;
      };

      const results: DiscoveredCandidate[] = [];
      const seenNames = new Set<string>();

      for (let i = 0; i < selectedToProbe.length; i += 3) {
        const batch = selectedToProbe.slice(i, i + 3);
        const probedBatch = await Promise.all(
          batch.map(async (ch): Promise<DiscoveredCandidate> => {
            const cc = normalizeIsoCountryCode(ch.country || '');
            const mappedCat = normalizeCat(ch.categories || []);
            const langCode = (cache.countryLanguages.get(cc) || [])[0] || '';
            const language =
              (langCode && cache.languageNameByCode.get(langCode.toLowerCase())) ||
              (regionKey === 'kolkata' || cc === 'BD' ? 'Bengali' : 'International');
            const logoUrl = safeHttpUrl(cache.logoByChannel.get(ch.id) || '').slice(0, 512);
            const website = safeHttpUrl(ch.website || '').slice(0, 512);
            const probe = await resolveAndProbeChannel({ name: ch.name, country: cc, tvgId: ch.id });
            const liveServers = probe.servers.slice(0, 5);
            const bestLatency = liveServers.reduce<number | null>(
              (min, s) =>
                typeof s.lastLatencyMs === 'number' && s.lastLatencyMs > 0
                  ? min === null || s.lastLatencyMs < min
                    ? s.lastLatencyMs
                    : min
                  : min,
              null,
            );

            return {
              id: slugify(`${ch.name}-${cc}`),
              name: ch.name.slice(0, 120),
              countryCode: cc,
              countryName: cache.countryNameByCode.get(cc) || regionDef.label,
              categoryId: mappedCat.id,
              categoryName: mappedCat.name,
              language: language.slice(0, 60),
              logoUrl,
              officialWebsiteUrl: website || probe.officialWebsiteUrl || '',
              source: 'iptv-org',
              checkStatus: liveServers.length > 0 ? 'verified_live' : 'offline',
              latencyMs: bestLatency,
              message:
                liveServers.length > 0
                  ? `${liveServers.length} verified live server(s) ready${liveServers.some((s) => s.corsAllowed === false) ? ' (Fast Relay enabled)' : ' (Direct)'}`
                  : probe.message || 'No currently reachable public stream URL.',
              servers: liveServers.map((s, idx) => ({
                serverSlot: idx + 1,
                serverName: s.serverName || `Server ${idx + 1}`,
                streamUrl: s.streamUrl,
                protocol: s.protocol,
                quality: s.quality || 'Auto',
                corsAllowed: s.corsAllowed,
                lastHttpCode: s.lastHttpCode,
                lastLatencyMs: s.lastLatencyMs,
              })),
            };
          }),
        );

        for (const item of probedBatch) {
          const norm = item.name.toLowerCase().trim();
          if (seenNames.has(norm)) continue;
          seenNames.add(norm);
          results.push(item);
        }
      }

      // 4) Also surface AI-suggested / known popular broadcasters with NO public stream as honest "Missing URL"
      for (const ch of poolWithoutStreams.slice(0, 4)) {
        const norm = ch.name.toLowerCase().trim();
        if (seenNames.has(norm)) continue;
        seenNames.add(norm);
        const cc = normalizeIsoCountryCode(ch.country || '');
        const mappedCat = normalizeCat(ch.categories || []);
        results.push({
          id: slugify(`${ch.name}-${cc}`),
          name: ch.name.slice(0, 120),
          countryCode: cc,
          countryName: cache.countryNameByCode.get(cc) || regionDef.label,
          categoryId: mappedCat.id,
          categoryName: mappedCat.name,
          language: regionKey === 'kolkata' || cc === 'BD' ? 'Bengali' : 'International',
          logoUrl: safeHttpUrl(cache.logoByChannel.get(ch.id) || '').slice(0, 512),
          officialWebsiteUrl: safeHttpUrl(ch.website || '').slice(0, 512),
          source: 'iptv-org',
          checkStatus: 'missing_url',
          latencyMs: null,
          message: 'Missing URL — no public authorized stream found in directory. Do not add as Active without a valid URL.',
          servers: [],
        });
      }

      for (const sug of aiSuggestions) {
        if (results.length >= maxResults + 6) break;
        const norm = sug.name.toLowerCase().trim();
        const cc = normalizeIsoCountryCode(sug.countryCode || 'INT');
        const idCand = slugify(`${sug.name}-${cc}`);
        if (seenNames.has(norm) || isDuplicate(sug.name, idCand)) continue;
        seenNames.add(norm);
        const catNorm = normalizeCat([sug.category]);
        results.push({
          id: idCand,
          name: sug.name.slice(0, 120),
          countryCode: cc,
          countryName: cache.countryNameByCode.get(cc) || regionDef.label,
          categoryId: catNorm.id,
          categoryName: catNorm.name,
          language: (sug.language || 'International').slice(0, 60),
          logoUrl: '',
          officialWebsiteUrl: '',
          source: 'ai-metadata',
          checkStatus: 'missing_url',
          latencyMs: null,
          message: 'Missing URL — AI identified broadcaster metadata only; no verified public stream URL available yet.',
          servers: [],
        });
      }

      const verifiedCount = results.filter((r) => r.checkStatus === 'verified_live').length;
      const missingCount = results.filter((r) => r.checkStatus === 'missing_url').length;
      const offlineCount = results.filter((r) => r.checkStatus === 'offline').length;

      res.json({
        region: regionDef.label,
        category: catKey,
        aiUsed,
        totalCandidates: results.length,
        verifiedCount,
        missingCount,
        offlineCount,
        candidates: results,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'AI channel discovery failed.',
      });
    }
  });

  // ===================================================================
  // Autonomous Server-Side Channel Monitor & Public Health Snapshot
  // ===================================================================
  interface MonitoredServerInput {
    id: string;
    serverSlot: number;
    serverName: string;
    streamUrl: string;
    protocol: 'HLS' | 'MP4' | 'DASH';
    referer?: string;
  }

  interface MonitoredChannelInput {
    id: string;
    name: string;
    countryCode: string;
    categoryId: string;
    servers: MonitoredServerInput[];
  }

  interface ServerMonitorChannelReport {
    channelId: string;
    name: string;
    countryCode: string;
    categoryId: string;
    status: 'online' | 'offline' | 'rate_limited' | 'drm_protected' | 'no_stream';
    bestLatencyMs: number | null;
    corsAllowed: boolean;
    workingServerId: string | null;
    checkedServers: number;
    onlineServers: number;
    errorMessage: string;
    checkedAt: string;
    backupServers: Array<{
      id: string;
      serverSlot: number;
      serverName: string;
      streamUrl: string;
      protocol: 'HLS' | 'MP4' | 'DASH';
      quality: string;
      priority: number;
      isActive: boolean;
      corsAllowed: boolean;
      lastStatus: 'online';
      lastHttpCode?: number;
      lastLatencyMs: number;
      lastError: string;
      lastCheckedAt: string;
    }>;
  }

  interface ServerMonitorLog {
    ts: string;
    level: 'info' | 'online' | 'offline' | 'repaired' | 'warning';
    channel?: string;
    message: string;
  }

  const serverMonitor: {
    enabled: boolean;
    intervalMinutes: 5 | 10 | 15 | 30 | 60;
    running: boolean;
    lastRunAt: string | null;
    nextRunAt: string | null;
    syncedAt: string | null;
    channels: MonitoredChannelInput[];
    results: Map<string, ServerMonitorChannelReport>;
    logs: ServerMonitorLog[];
  } = {
    enabled: true,
    intervalMinutes: 10,
    running: false,
    lastRunAt: null,
    nextRunAt: null,
    syncedAt: null,
    channels: [],
    results: new Map(),
    logs: [],
  };

  function pushMonitorLog(level: ServerMonitorLog['level'], message: string, channel?: string) {
    serverMonitor.logs.unshift({
      ts: new Date().toISOString(),
      level,
      ...(channel ? { channel } : {}),
      message: message.slice(0, 260),
    });
    if (serverMonitor.logs.length > 60) {
      serverMonitor.logs.length = 60;
    }
  }

  async function runServerMonitorCycle(trigger: 'manual' | 'schedule' | 'auto-sync') {
    if (serverMonitor.running || serverMonitor.channels.length === 0) return;
    serverMonitor.running = true;
    const startedAt = Date.now();
    let onlineCount = 0;
    let offlineCount = 0;
    let rateLimitedCount = 0;
    let repairedCount = 0;

    pushMonitorLog(
      'info',
      `[${trigger}] Monitoring ${serverMonitor.channels.length} channel(s) on server...`,
    );

    try {
      const CONCURRENCY = 3;
      const list = serverMonitor.channels;
      for (let i = 0; i < list.length; i += CONCURRENCY) {
        const batch = list.slice(i, i + CONCURRENCY);
        await Promise.all(
          batch.map(async (ch) => {
            const activeSrvs = ch.servers.filter((s) => s.streamUrl && /^https?:\/\//i.test(s.streamUrl));
            const checkedAt = new Date().toISOString();

            if (activeSrvs.length === 0) {
              // Still try finding a real public backup if channel currently has no URL
              const probe = await resolveAndProbeChannel({
                name: ch.name,
                country: ch.countryCode,
              }).catch(() => null);
              const backups = (probe?.servers || []).slice(0, 3);
              if (backups.length > 0) repairedCount += 1;
              serverMonitor.results.set(ch.id, {
                channelId: ch.id,
                name: ch.name,
                countryCode: ch.countryCode,
                categoryId: ch.categoryId,
                status: 'no_stream',
                bestLatencyMs: backups[0]?.lastLatencyMs ?? null,
                corsAllowed: Boolean(backups[0]?.corsAllowed),
                workingServerId: null,
                checkedServers: 0,
                onlineServers: 0,
                errorMessage: backups.length > 0 ? 'No saved URL — verified backup ready.' : 'No public stream URL found.',
                checkedAt,
                backupServers: backups,
              });
              return;
            }

            let bestLatency: number | null = null;
            let bestCors = false;
            let workingServerId: string | null = null;
            let onlineSrvs = 0;
            let saw429 = false;
            let sawDrm = false;
            let lastErr = '';

            for (const srv of activeSrvs.slice(0, 4)) {
              const headers = buildSafeHeaders('', srv.referer || '');
              const check = await performCachedStreamCheck(srv.streamUrl, srv.protocol || 'HLS', headers, 2800, trigger === 'manual');
              if (check.valid) {
                onlineSrvs += 1;
                if (bestLatency === null || check.latencyMs < bestLatency) {
                  bestLatency = check.latencyMs;
                  bestCors = Boolean(check.corsAllowed);
                  workingServerId = srv.id;
                }
              } else {
                if (check.reasonCode === 'http_429') saw429 = true;
                if (check.status === 'drm_protected') sawDrm = true;
                if (!lastErr) lastErr = check.message;
              }
            }

            if (onlineSrvs > 0) {
              onlineCount += 1;
              serverMonitor.results.set(ch.id, {
                channelId: ch.id,
                name: ch.name,
                countryCode: ch.countryCode,
                categoryId: ch.categoryId,
                status: 'online',
                bestLatencyMs: bestLatency,
                corsAllowed: bestCors,
                workingServerId,
                checkedServers: Math.min(4, activeSrvs.length),
                onlineServers: onlineSrvs,
                errorMessage: '',
                checkedAt,
                backupServers: [],
              });
              return;
            }

            // Channel failed — automatically look for a real verified backup stream in the catalog!
            let backups: ServerMonitorChannelReport['backupServers'] = [];
            if (!saw429) {
              const probe = await resolveAndProbeChannel({
                name: ch.name,
                country: ch.countryCode,
              }).catch(() => null);
              const existingSet = new Set(activeSrvs.map((s) => s.streamUrl.trim()));
              const freshOnly = (probe?.servers || []).filter((s) => !existingSet.has(s.streamUrl.trim()));
              backups = (freshOnly.length > 0 ? freshOnly : probe?.servers || []).slice(0, 3);
            }

            if (saw429) {
              rateLimitedCount += 1;
            } else {
              offlineCount += 1;
            }
            if (backups.length > 0) {
              repairedCount += 1;
              pushMonitorLog(
                'repaired',
                `Verified ${backups.length} live backup server(s) for failed channel.`,
                ch.name,
              );
            } else if (!saw429) {
              pushMonitorLog('offline', lastErr || 'All configured servers offline.', ch.name);
            }

            serverMonitor.results.set(ch.id, {
              channelId: ch.id,
              name: ch.name,
              countryCode: ch.countryCode,
              categoryId: ch.categoryId,
              status: saw429 ? 'rate_limited' : sawDrm ? 'drm_protected' : 'offline',
              bestLatencyMs: backups[0]?.lastLatencyMs ?? null,
              corsAllowed: Boolean(backups[0]?.corsAllowed),
              workingServerId: null,
              checkedServers: Math.min(4, activeSrvs.length),
              onlineServers: 0,
              errorMessage: lastErr || 'Stream unreachable.',
              checkedAt,
              backupServers: backups,
            });
          }),
        );
        // Gentle pause between batches so stream hosts do not rate-limit
        if (i + CONCURRENCY < list.length) {
          await new Promise((r) => setTimeout(r, 180));
        }
      }

      const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
      serverMonitor.lastRunAt = new Date().toISOString();
      serverMonitor.nextRunAt = serverMonitor.enabled
        ? new Date(Date.now() + serverMonitor.intervalMinutes * 60_000).toISOString()
        : null;
      pushMonitorLog(
        'online',
        `Scan finished in ${elapsedSec}s — ${onlineCount} online, ${offlineCount} offline, ${rateLimitedCount} rate-limited, ${repairedCount} backup suggestion(s).`,
      );
    } finally {
      serverMonitor.running = false;
    }
  }

  // Lightweight server-side scheduler tick (keeps running even when Admin closes the browser tab)
  const monitorTickTimer = setInterval(() => {
    if (!serverMonitor.enabled || serverMonitor.running || serverMonitor.channels.length === 0) return;
    const nextMs = serverMonitor.nextRunAt ? Date.parse(serverMonitor.nextRunAt) : 0;
    if (!Number.isFinite(nextMs) || Date.now() >= nextMs) {
      void runServerMonitorCycle('schedule');
    }
  }, 30_000);
  if (typeof monitorTickTimer.unref === 'function') {
    monitorTickTimer.unref();
  }

  // Public fast read-only health snapshot so ALL viewers immediately skip dead URLs and choose the fastest server
  app.get('/api/catalog/health-snapshot', (_req: Request, res: Response) => {
    const urls: Record<
      string,
      {
        valid: boolean;
        status: string;
        latencyMs: number;
        corsAllowed: boolean;
        httpStatus: number | null;
        checkedAt: string;
      }
    > = {};
    const now = Date.now();
    for (const [key, entry] of urlCheckCache) {
      if (entry.expiresAt <= now) continue;
      const rawUrl = key.split('|')[0];
      if (!rawUrl) continue;
      const prev = urls[rawUrl];
      if (!prev || entry.result.checkedAt >= prev.checkedAt) {
        urls[rawUrl] = {
          valid: entry.result.valid,
          status: entry.result.status,
          latencyMs: entry.result.latencyMs,
          corsAllowed: entry.result.corsAllowed,
          httpStatus: entry.result.httpStatus,
          checkedAt: entry.result.checkedAt,
        };
      }
    }
    res.setHeader('Cache-Control', 'public, max-age=30');
    res.json({
      updatedAt: serverMonitor.lastRunAt || new Date().toISOString(),
      monitorActive: serverMonitor.enabled && serverMonitor.channels.length > 0,
      count: Object.keys(urls).length,
      urls,
    });
  });

  app.get('/api/admin/monitor/status', (_req: Request, res: Response) => {
    const reports = Array.from(serverMonitor.results.values());
    const online = reports.filter((r) => r.status === 'online').length;
    const offline = reports.filter((r) => r.status === 'offline' || r.status === 'drm_protected').length;
    const rateLimited = reports.filter((r) => r.status === 'rate_limited').length;
    const noStream = reports.filter((r) => r.status === 'no_stream').length;
    const backupReady = reports.filter((r) => r.backupServers.length > 0).length;

    res.json({
      enabled: serverMonitor.enabled,
      intervalMinutes: serverMonitor.intervalMinutes,
      running: serverMonitor.running,
      lastRunAt: serverMonitor.lastRunAt,
      nextRunAt: serverMonitor.nextRunAt,
      syncedAt: serverMonitor.syncedAt,
      monitoredCount: serverMonitor.channels.length,
      stats: {
        total: reports.length,
        online,
        offline,
        rateLimited,
        noStream,
        backupReady,
      },
      // Sort problem channels & backup-ready items first for Admin attention
      reports: reports.sort((a, b) => {
        const rank = (r: ServerMonitorChannelReport) => {
          if (r.backupServers.length > 0) return 0;
          if (r.status === 'offline' || r.status === 'drm_protected') return 1;
          if (r.status === 'rate_limited') return 2;
          if (r.status === 'no_stream') return 3;
          return 4;
        };
        return rank(a) - rank(b) || a.name.localeCompare(b.name);
      }),
      logs: serverMonitor.logs.slice(0, 40),
    });
  });

  app.post('/api/admin/monitor/config', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      enabled?: boolean;
      intervalMinutes?: number;
      channels?: MonitoredChannelInput[];
    };
    if (typeof body.enabled === 'boolean') {
      serverMonitor.enabled = body.enabled;
      pushMonitorLog('info', `Server Auto-Monitor turned ${body.enabled ? 'ON' : 'OFF'}.`);
    }
    if (
      body.intervalMinutes === 5 ||
      body.intervalMinutes === 10 ||
      body.intervalMinutes === 15 ||
      body.intervalMinutes === 30 ||
      body.intervalMinutes === 60
    ) {
      serverMonitor.intervalMinutes = body.intervalMinutes;
    }
    let triggerFirstScan = false;
    if (Array.isArray(body.channels)) {
      const cleaned: MonitoredChannelInput[] = [];
      for (const ch of body.channels.slice(0, 160)) {
        if (!ch || typeof ch.id !== 'string' || typeof ch.name !== 'string') continue;
        const servers: MonitoredServerInput[] = Array.isArray(ch.servers)
          ? ch.servers
              .filter((s) => s && typeof s.streamUrl === 'string' && /^https?:\/\//i.test(s.streamUrl.trim()))
              .slice(0, 5)
              .map((s) => ({
                id: String(s.id || '').slice(0, 100),
                serverSlot: Number(s.serverSlot) || 1,
                serverName: String(s.serverName || 'Server').slice(0, 80),
                streamUrl: s.streamUrl.trim().slice(0, 1024),
                protocol: s.protocol === 'MP4' || s.protocol === 'DASH' ? s.protocol : 'HLS',
                ...(typeof s.referer === 'string' && s.referer.trim() ? { referer: s.referer.trim().slice(0, 512) } : {}),
              }))
          : [];
        cleaned.push({
          id: ch.id.slice(0, 100),
          name: ch.name.slice(0, 120),
          countryCode: String(ch.countryCode || '').slice(0, 10),
          categoryId: String(ch.categoryId || '').slice(0, 64),
          servers,
        });
      }
      const hadNone = serverMonitor.channels.length === 0 && cleaned.length > 0;
      serverMonitor.channels = cleaned;
      serverMonitor.syncedAt = new Date().toISOString();
      if (hadNone && serverMonitor.enabled) {
        triggerFirstScan = true;
      }
    }

    serverMonitor.nextRunAt = serverMonitor.enabled
      ? new Date(Date.now() + serverMonitor.intervalMinutes * 60_000).toISOString()
      : null;

    if (triggerFirstScan) {
      void runServerMonitorCycle('auto-sync');
    }

    res.json({
      ok: true,
      enabled: serverMonitor.enabled,
      intervalMinutes: serverMonitor.intervalMinutes,
      monitoredCount: serverMonitor.channels.length,
      running: serverMonitor.running,
      nextRunAt: serverMonitor.nextRunAt,
    });
  });

  app.post('/api/admin/monitor/run-now', (_req: Request, res: Response) => {
    if (serverMonitor.running) {
      res.json({ started: false, running: true, message: 'Server monitor scan is already running.' });
      return;
    }
    if (serverMonitor.channels.length === 0) {
      res.json({ started: false, running: false, message: 'No channels synced yet. Open Admin Assistant to sync.' });
      return;
    }
    void runServerMonitorCycle('manual');
    res.json({ started: true, running: true, monitoredCount: serverMonitor.channels.length });
  });

  // Full global sports channel catalog across ALL countries (sorted stream-backed first)
  app.get('/api/catalog/sports', async (req: Request, res: Response) => {
    try {
      const cache = await loadCatalogCache();
      const rawCountryParam = String(req.query.country || '').toUpperCase().trim();
      const countryCodes = rawCountryParam && rawCountryParam !== 'ALL'
        ? new Set(
            rawCountryParam
              .split(',')
              .map((c) => normalizeIptvCountryCode(c.trim()))
              .filter(Boolean),
          )
        : null;
      const queryParam = String(req.query.q || '').toLowerCase().trim();
      const sportFilter = String(req.query.sport || 'all').toLowerCase().trim();
      const withStreamsOnly = req.query.withStreams === '1' || req.query.withStreams === 'true';
      const maxLimit = Math.min(2500, Math.max(1, Number(req.query.limit) || 2500));

      const countryStats = new Map<string, { code: string; name: string; flag: string; total: number; withStreams: number }>();
      const sportCounts: Record<SportBucket, number> = {
        cricket: 0,
        football: 0,
        tennis: 0,
        basketball: 0,
        motorsports: 0,
        combat: 0,
        rugby: 0,
        other: 0,
      };
      const allSports: Array<DiscoveredChannel & { sportType: SportBucket }> = [];

      for (const ch of cache.channels) {
        if (!isSportChannelRaw(ch)) continue;

        const rawCc = (ch.country || '').toUpperCase();
        const isoCc = normalizeIsoCountryCode(rawCc);
        const indexedStreams = cache.streamsByChannel.get(ch.id) || [];
        const hasStreams = indexedStreams.length > 0;
        const countryName = cache.countryNameByCode.get(isoCc) || cache.countryNameByCode.get(rawCc) || isoCc || 'International';
        const sportType = classifySportBucket({
          name: ch.name,
          broadcaster: ch.network || ch.owners?.[0],
          website: ch.website,
          country: isoCc,
        });
        sportCounts[sportType] += 1;

        const stat = countryStats.get(isoCc) || {
          code: isoCc,
          name: countryName,
          flag: cache.countries.find((c) => c.code.toUpperCase() === rawCc || c.code.toUpperCase() === isoCc)?.flag || '',
          total: 0,
          withStreams: 0,
        };
        stat.total += 1;
        if (hasStreams) stat.withStreams += 1;
        countryStats.set(isoCc, stat);

        if (sportFilter !== 'all' && sportType !== sportFilter) continue;
        if (countryCodes && !countryCodes.has(rawCc) && !countryCodes.has(isoCc)) continue;
        if (withStreamsOnly && !hasStreams) continue;
        if (queryParam) {
          const hay = `${ch.name} ${ch.network || ''} ${(ch.alt_names || []).join(' ')} ${countryName} ${isoCc} ${sportType}`.toLowerCase();
          if (!hay.includes(queryParam)) continue;
        }

        const langCode = (cache.countryLanguages.get(rawCc) || cache.countryLanguages.get(isoCc) || [])[0]?.toLowerCase() || '';
        const language = (langCode && cache.languageNameByCode.get(langCode)) || 'International';

        allSports.push({
          id: makeSlug(`${ch.name}-${isoCc}`, 76),
          tvgId: ch.id,
          name: ch.name.slice(0, 120),
          broadcaster: (ch.network || ch.owners?.[0] || ch.name).slice(0, 120),
          countryCode: isoCc,
          countryName,
          categoryRaw: 'sports',
          sportType,
          language: language.slice(0, 60),
          logoUrl: cache.logoByChannel.get(ch.id) || '',
          officialWebsiteUrl: safeHttpUrl(ch.website).slice(0, 512),
          streamUrl: '',
          protocol: 'NONE',
          quality: indexedStreams[0]?.quality || 'Auto',
          userAgent: '',
          referer: '',
          candidateStreamCount: indexedStreams.length,
          source: hasStreams ? 'iptv-org-streams' : 'iptv-org-metadata',
          authorizationStatus: hasStreams ? 'unverified_public' : 'website_only',
        });
      }

      // Sort stream-backed channels first, then by stream count, logo, website, name
      allSports.sort((a, b) => {
        const sa = ((a.candidateStreamCount || 0) > 0 ? 10 : 0) + (a.logoUrl ? 2 : 0) + (a.officialWebsiteUrl ? 1 : 0);
        const sb = ((b.candidateStreamCount || 0) > 0 ? 10 : 0) + (b.logoUrl ? 2 : 0) + (b.officialWebsiteUrl ? 1 : 0);
        return sb - sa || (b.candidateStreamCount || 0) - (a.candidateStreamCount || 0) || a.name.localeCompare(b.name);
      });

      const countries = Array.from(countryStats.values()).sort(
        (a, b) => b.withStreams - a.withStreams || b.total - a.total || a.name.localeCompare(b.name),
      );

      res.setHeader('Cache-Control', 'public, max-age=180, stale-while-revalidate=600');
      res.json({
        totalSports: allSports.length,
        totalWithStreams: allSports.filter((s) => (s.candidateStreamCount || 0) > 0).length,
        totalCountries: countries.length,
        sportCounts,
        countries,
        channels: allSports.slice(0, maxLimit),
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to load global sports channels.',
      });
    }
  });

  // Discover real channels from IPTV-org metadata + streams.json (with optional country playlist merge)
  app.get('/api/catalog/discover', async (req: Request, res: Response) => {
    try {
      const cache = await loadCatalogCache();
      const rawCountryParam = String(req.query.country || '').toUpperCase().trim();
      const countryCodes = rawCountryParam && rawCountryParam !== 'ALL'
        ? new Set(
            rawCountryParam
              .split(',')
              .map((c) => normalizeIptvCountryCode(c.trim()))
              .filter(Boolean),
          )
        : null;
      const categoryParam = String(req.query.category || '').toLowerCase().trim();
      const queryParam = String(req.query.q || '').toLowerCase().trim();
      const includePlaylist = req.query.includePlaylist === '1' || req.query.includePlaylist === 'true';
      const includeStreams = includePlaylist || req.query.includeStreams === '1' || req.query.includeStreams === 'true';
      const maxLimit = Math.min(250, Math.max(1, Number(req.query.limit) || 60));

      // Optionally load country M3U playlist as fallback stream matching
      const playlistById = new Map<string, ParsedM3UEntry>();
      if (includePlaylist && /^[A-Z]{2}$/.test(rawCountryParam)) {
        const plCode = rawCountryParam === 'UK' ? 'gb' : rawCountryParam.toLowerCase();
        const entries = await fetchCountryPlaylist(plCode).catch(() => []);
        for (const e of entries) {
          if (e.tvgId) {
            const baseId = e.tvgId.split('@')[0];
            if (!playlistById.has(baseId)) playlistById.set(baseId, e);
          }
          const nameKey = e.cleanName.toLowerCase();
          if (!playlistById.has(nameKey)) playlistById.set(nameKey, e);
        }
      }

      const allMatched: DiscoveredChannel[] = [];
      for (const ch of cache.channels) {
        const rawCc = (ch.country || '').toUpperCase();
        if (countryCodes && !countryCodes.has(rawCc)) continue;
        const isoCc = normalizeIsoCountryCode(rawCc);
        const cats = (ch.categories || ['general']).map((c) => c.toLowerCase());
        if (categoryParam && categoryParam !== 'all' && !cats.includes(categoryParam)) continue;
        if (queryParam) {
          const hay = `${ch.name} ${ch.network || ''} ${(ch.alt_names || []).join(' ')} ${isoCc} ${cats.join(' ')}`.toLowerCase();
          if (!hay.includes(queryParam)) continue;
        }

        const baseLogo = cache.logoByChannel.get(ch.id) || '';
        const indexedStreams = cache.streamsByChannel.get(ch.id) || [];
        const plEntry = includePlaylist
          ? playlistById.get(ch.id) || playlistById.get(ch.name.toLowerCase())
          : undefined;

        const mergedStreams: DiscoveredStreamCandidate[] = [];
        if (includeStreams) {
          const seenUrls = new Set<string>();
          for (const st of indexedStreams) {
            if (!seenUrls.has(st.url) && mergedStreams.length < 5) {
              seenUrls.add(st.url);
              mergedStreams.push(st);
            }
          }
          if (plEntry && !seenUrls.has(plEntry.streamUrl) && mergedStreams.length < 5) {
            mergedStreams.push({
              url: plEntry.streamUrl,
              protocol: plEntry.protocol,
              quality: plEntry.quality,
              userAgent: plEntry.userAgent || undefined,
              referer: plEntry.referer || undefined,
            });
          }
        }

        const primary = mergedStreams[0];
        const langCode = (cache.countryLanguages.get(rawCc) || cache.countryLanguages.get(isoCc) || [])[0]?.toLowerCase() || '';
        const language = (langCode && cache.languageNameByCode.get(langCode)) || 'International';

        allMatched.push({
          id: makeSlug(`${ch.name}-${isoCc}`, 76),
          tvgId: ch.id,
          name: ch.name.slice(0, 120),
          broadcaster: (ch.network || ch.owners?.[0] || ch.name).slice(0, 120),
          countryCode: isoCc,
          countryName: cache.countryNameByCode.get(isoCc) || cache.countryNameByCode.get(rawCc) || isoCc,
          categoryRaw: cats[0] || 'general',
          language: language.slice(0, 60),
          logoUrl: baseLogo || plEntry?.logoUrl || '',
          officialWebsiteUrl: safeHttpUrl(ch.website).slice(0, 512),
          streamUrl: includeStreams ? primary?.url || '' : '',
          protocol: includeStreams ? primary?.protocol || 'NONE' : 'NONE',
          quality: primary?.quality || 'Auto',
          userAgent: primary?.userAgent || '',
          referer: primary?.referer || '',
          candidateStreamCount: indexedStreams.length || (plEntry ? 1 : 0),
          ...(includeStreams && mergedStreams.length > 0 ? { streams: mergedStreams } : {}),
          source: indexedStreams.length > 0 && includeStreams
            ? 'iptv-org-streams'
            : plEntry
              ? 'iptv-org-playlist'
              : 'iptv-org-metadata',
          authorizationStatus: (indexedStreams.length > 0 && includeStreams) || plEntry ? 'unverified_public' : 'website_only',
        });
      }

      // Sort so entries with candidate streams, logos & official websites appear first
      allMatched.sort((a, b) => {
        const scoreA = ((a.candidateStreamCount || 0) > 0 ? 6 : 0) + (a.logoUrl ? 2 : 0) + (a.officialWebsiteUrl ? 1 : 0);
        const scoreB = ((b.candidateStreamCount || 0) > 0 ? 6 : 0) + (b.logoUrl ? 2 : 0) + (b.officialWebsiteUrl ? 1 : 0);
        return scoreB - scoreA || (b.candidateStreamCount || 0) - (a.candidateStreamCount || 0) || a.name.localeCompare(b.name);
      });

      const matched = allMatched.slice(0, maxLimit);

      res.setHeader('Cache-Control', 'public, max-age=180, stale-while-revalidate=600');
      res.json({
        totalMatched: allMatched.length,
        source: 'iptv-org',
        disclaimer:
          'Public metadata and stream discovery only. Verify individual stream availability and broadcaster authorization before publishing.',
        channels: matched,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Catalog discovery failed.',
      });
    }
  });

  // Discover channels WITH real backend stream verification (returns verified active backup servers + exact failure reasons)
  app.post('/api/catalog/discover-and-verify', async (req: Request, res: Response) => {
    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(clientIp)) {
      res.status(429).json({ error: 'Too many requests. Please wait a minute and retry.' });
      return;
    }

    try {
      const body = req.body as Record<string, unknown> | undefined;
      const rawCountry = String(body?.country || 'BD').toUpperCase().trim();
      const countryParam = rawCountry && rawCountry !== 'ALL' ? normalizeIptvCountryCode(rawCountry) : rawCountry;
      const categoryParam = String(body?.category || '').toLowerCase().trim();
      const maxChannels = Math.min(20, Math.max(1, Number(body?.limit) || 10));
      const requireHttps = body?.httpsOnly !== false;
      const cache = await loadCatalogCache();

      const candidates = cache.channels.filter((ch) => {
        const rawCc = (ch.country || '').toUpperCase();
        if (countryParam && countryParam !== 'ALL' && rawCc !== countryParam) return false;
        if (categoryParam && categoryParam !== 'all') {
          const cats = (ch.categories || ['general']).map((c) => c.toLowerCase());
          if (!cats.includes(categoryParam)) return false;
        }
        const sts = cache.streamsByChannel.get(ch.id) || [];
        return sts.length > 0 && (!requireHttps || sts.some((s) => s.url.startsWith('https://')));
      });

      // Prefer channels with logos & official websites & multiple streams
      candidates.sort((a, b) => {
        const sa = (cache.logoByChannel.has(a.id) ? 4 : 0) + (a.website ? 2 : 0) + Math.min(3, (cache.streamsByChannel.get(a.id) || []).length);
        const sb = (cache.logoByChannel.has(b.id) ? 4 : 0) + (b.website ? 2 : 0) + Math.min(3, (cache.streamsByChannel.get(b.id) || []).length);
        return sb - sa || a.name.localeCompare(b.name);
      });

      const slice = candidates.slice(0, maxChannels);
      const results = [];

      // Verify up to 3 candidate servers per channel with bounded concurrency
      for (const ch of slice) {
        const isoCc = normalizeIsoCountryCode(ch.country || '');
        const rawCc = (ch.country || '').toUpperCase();
        const langCode = (cache.countryLanguages.get(rawCc) || cache.countryLanguages.get(isoCc) || [])[0]?.toLowerCase() || '';
        const language = (langCode && cache.languageNameByCode.get(langCode)) || 'International';
        const sts = (cache.streamsByChannel.get(ch.id) || [])
          .filter((s) => !requireHttps || s.url.startsWith('https://'))
          .slice(0, 5);

        const checks = await Promise.all(
          sts.map(async (st) => {
            const headers = buildSafeHeaders(st.userAgent, st.referer);
            const validation = await performRealStreamCheck(st.url, st.protocol, headers, 6000);
            return { candidate: st, validation };
          }),
        );

        const verifiedServers = checks
          .filter((c) => c.validation.valid)
          .map((c, idx) => ({
            slot: idx + 1,
            serverName: `Server ${idx + 1}`,
            url: c.candidate.url,
            protocol: c.validation.detectedProtocol !== 'UNKNOWN' ? c.validation.detectedProtocol : c.candidate.protocol,
            quality: c.candidate.quality || 'Auto',
            userAgent: c.candidate.userAgent || '',
            referer: c.candidate.referer || '',
            httpStatus: c.validation.httpStatus,
            corsAllowed: c.validation.corsAllowed,
            latencyMs: c.validation.latencyMs,
            qualityVariants: c.validation.qualityVariants,
            message: c.validation.message,
            checkedAt: c.validation.checkedAt,
          }));

        const failedServers = checks
          .filter((c) => !c.validation.valid)
          .map((c) => ({
            url: c.candidate.url,
            status: c.validation.status,
            reasonCode: c.validation.reasonCode,
            httpStatus: c.validation.httpStatus,
            message: c.validation.message,
          }));

        const firstFail = failedServers[0];
        results.push({
          id: makeSlug(`${ch.name}-${isoCc}`, 76),
          tvgId: ch.id,
          name: ch.name.slice(0, 120),
          broadcaster: (ch.network || ch.owners?.[0] || ch.name).slice(0, 120),
          countryCode: isoCc,
          countryName: cache.countryNameByCode.get(isoCc) || cache.countryNameByCode.get(rawCc) || isoCc,
          categoryRaw: (ch.categories || ['general'])[0].toLowerCase(),
          language: language.slice(0, 60),
          logoUrl: cache.logoByChannel.get(ch.id) || '',
          officialWebsiteUrl: safeHttpUrl(ch.website).slice(0, 512),
          hasPlayableStream: verifiedServers.length > 0,
          status: verifiedServers.length > 0 ? 'online' : firstFail?.status || 'no_stream',
          statusReason: verifiedServers.length > 0
            ? verifiedServers[0].message
            : firstFail?.message || 'Website Only — no published direct stream.',
          verifiedServers,
          failedServers,
        });
      }

      res.json({
        country: rawCountry,
        checkedCount: results.length,
        playableCount: results.filter((r) => r.hasPlayableStream).length,
        disclaimer:
          'Only streams that passed live server verification are marked online. Confirm broadcast rights before enabling.',
        results,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Discovery verification failed.',
      });
    }
  });

  // Fetch & parse an IPTV-org country M3U playlist (e.g., bd, in, pk, us, gb)
  app.get('/api/catalog/playlist', async (req: Request, res: Response) => {
    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(clientIp)) {
      res.status(429).json({ error: 'Too many requests. Please wait a minute and retry.' });
      return;
    }
    try {
      const code = String(req.query.country || 'bd').toLowerCase().trim();
      if (code !== 'index' && !/^[a-z]{2}$/.test(code)) {
        res.status(400).json({ error: 'Use a 2-letter ISO country code (bd, in, pk, us, gb) or "index".' });
        return;
      }
      const entries = await fetchCountryPlaylist(code);
      res.setHeader('Cache-Control', 'public, max-age=120, stale-while-revalidate=300');
      res.json({
        countryCode: code.toUpperCase(),
        count: entries.length,
        disclaimer: 'Public playlist entries are unverified. Run stream validation and confirm broadcast rights before publishing.',
        entries,
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to load playlist.' });
    }
  });

  // Parse a custom M3U playlist URL (SSRF guarded) or raw pasted M3U text
  app.post('/api/catalog/parse-m3u', async (req: Request, res: Response) => {
    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(clientIp)) {
      res.status(429).json({ error: 'Too many requests. Please wait a minute and retry.' });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    const rawContent = typeof body?.content === 'string' ? body.content : '';
    const playlistUrl = typeof body?.url === 'string' ? body.url.trim() : '';

    if (rawContent.trim()) {
      const entries = parseM3UContent(rawContent.slice(0, 2 * 1024 * 1024), 400);
      res.json({ count: entries.length, entries });
      return;
    }

    if (!playlistUrl) {
      res.status(400).json({ error: 'Provide either an authorized M3U URL or raw M3U text.' });
      return;
    }

    let safeUrl: URL;
    try {
      safeUrl = await assertSafeExternalUrl(playlistUrl);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid playlist URL.' });
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const upstream = await fetch(safeUrl.toString(), {
        headers: { 'User-Agent': 'SSM-TV-Importer/1.0' },
        redirect: 'manual',
        signal: controller.signal,
      });
      if (!upstream.ok) {
        await upstream.body?.cancel().catch(() => {});
        res.status(502).json({ error: `Playlist server returned HTTP ${upstream.status}.` });
        return;
      }
      const { text } = await readBoundedText(upstream, 2 * 1024 * 1024);
      const entries = parseM3UContent(text, 400);
      res.json({ count: entries.length, entries });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to fetch playlist URL.',
      });
    } finally {
      clearTimeout(timeout);
    }
  });

  // Real stream validator endpoint
  app.post('/api/validate-stream', async (req: Request, res: Response) => {
    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(clientIp)) {
      res.status(429).json({
        valid: false,
        status: 'error',
        message: 'Too many stream validation requests. Please wait a minute and try again.',
      });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    const streamUrl = typeof body?.url === 'string' ? body.url.trim() : '';
    const protocolHint = typeof body?.protocol === 'string' ? body.protocol.toUpperCase() : '';

    if (streamUrl.length > 1024) {
      res.status(400).json({
        valid: false,
        status: 'error',
        message: 'Stream URL exceeds the maximum length of 1024 characters.',
      });
      return;
    }

    const headers = buildSafeHeaders(body?.userAgent, body?.referer, body?.customHeaders);
    const forceFresh = body?.fresh === true;
    const result = await performCachedStreamCheck(streamUrl, protocolHint, headers, 5000, forceFresh);
    res.json(result);
  });

  // Efficient low-concurrency background health check endpoint (reuses URL cache & avoids re-probing live/dead URLs repeatedly)
  app.post('/api/health/check-streams', async (req: Request, res: Response) => {
    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(clientIp)) {
      res.status(429).json({ error: 'Too many background health check requests. Wait a moment.' });
      return;
    }
    const body = (req.body || {}) as {
      items?: Array<{ id?: string; url?: string; protocol?: string; referer?: string }>;
      fresh?: boolean;
    };
    const items = Array.isArray(body.items) ? body.items.slice(0, 20) : [];
    const results: Array<ValidationResult & { id: string }> = [];
    const CONCURRENCY = 4;

    for (let i = 0; i < items.length; i += CONCURRENCY) {
      const batch = items.slice(i, i + CONCURRENCY);
      const checked = await Promise.all(
        batch.map(async (item) => {
          const id = String(item?.id || '').slice(0, 120);
          const url = String(item?.url || '').trim().slice(0, 1024);
          const protocol = String(item?.protocol || 'HLS').toUpperCase();
          const headers = buildSafeHeaders('', item?.referer || '');
          const result = await performCachedStreamCheck(url, protocol, headers, 3000, Boolean(body.fresh));
          return { id, ...result };
        }),
      );
      results.push(...checked);
    }

    res.json({
      checked: results.length,
      online: results.filter((r) => r.valid).length,
      offline: results.filter((r) => !r.valid).length,
      results,
    });
  });

  // ===================================================================
  // Real-Time Live Matches & Today's Fixtures (Public ESPN Feeds)
  // ===================================================================
  type LiveSportKey =
    | 'cricket'
    | 'football'
    | 'basketball'
    | 'tennis'
    | 'rugby'
    | 'motorsports'
    | 'combat'
    | 'hockey'
    | 'nfl';

  interface NormalizedMatchTeam {
    name: string;
    shortName: string;
    score: string;
    logoUrl: string;
    homeAway: string;
    winner?: boolean;
  }

  interface NormalizedLiveMatch {
    id: string;
    sport: LiveSportKey;
    sportLabel: string;
    scope: 'international' | 'domestic';
    league: string;
    name: string;
    state: 'in' | 'pre' | 'post';
    statusText: string;
    summary: string;
    date: string;
    venue: string;
    broadcasts: string[];
    matchUrl?: string;
    teams: NormalizedMatchTeam[];
  }

  interface LiveMatchesCacheEntry {
    fetchedAt: number;
    matches: NormalizedLiveMatch[];
  }

  const LIVE_MATCHES_TTL_MS = 60_000;
  let liveMatchesCache: LiveMatchesCacheEntry | null = null;
  let liveMatchesPromise: Promise<NormalizedLiveMatch[]> | null = null;

  const LIVE_SPORT_LABELS: Record<LiveSportKey, string> = {
    cricket: 'Cricket',
    football: 'Football',
    basketball: 'Basketball',
    tennis: 'Tennis',
    rugby: 'Rugby',
    motorsports: 'Motorsport',
    combat: 'Combat / MMA',
    hockey: 'Hockey',
    nfl: 'American Football',
  };

  // Hardcoded allowlisted public ESPN endpoints (zero SSRF risk)
  const ESPN_HEADER_FEEDS: Array<{ sport: LiveSportKey; url: string }> = [
    { sport: 'cricket', url: 'https://site.web.api.espn.com/apis/v2/scoreboard/header?sport=cricket' },
    { sport: 'football', url: 'https://site.web.api.espn.com/apis/v2/scoreboard/header?sport=soccer' },
    { sport: 'tennis', url: 'https://site.web.api.espn.com/apis/v2/scoreboard/header?sport=tennis' },
    { sport: 'rugby', url: 'https://site.web.api.espn.com/apis/v2/scoreboard/header?sport=rugby' },
    { sport: 'combat', url: 'https://site.web.api.espn.com/apis/v2/scoreboard/header?sport=mma' },
  ];

  const ESPN_SCOREBOARD_FEEDS: Array<{ sport: LiveSportKey; leagueHint: string; url: string }> = [
    { sport: 'football', leagueHint: 'Premier League', url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard' },
    { sport: 'football', leagueHint: 'La Liga', url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/esp.1/scoreboard' },
    { sport: 'football', leagueHint: 'UEFA Champions League', url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.champions/scoreboard' },
    { sport: 'football', leagueHint: 'Serie A', url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/ita.1/scoreboard' },
    { sport: 'football', leagueHint: 'Bundesliga', url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/ger.1/scoreboard' },
    { sport: 'football', leagueHint: 'Ligue 1', url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/fra.1/scoreboard' },
    { sport: 'football', leagueHint: 'Europa League', url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.europa/scoreboard' },
    { sport: 'football', leagueHint: 'Saudi Pro League', url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/ksa.1/scoreboard' },
    { sport: 'football', leagueHint: 'Indian Super League', url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/ind.1/scoreboard' },
    { sport: 'football', leagueHint: 'MLS', url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/usa.1/scoreboard' },
    { sport: 'football', leagueHint: 'International Friendly', url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/fifa.friendly/scoreboard' },
    { sport: 'football', leagueHint: 'UEFA Nations League', url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.nations/scoreboard' },
    { sport: 'football', leagueHint: 'Copa Libertadores', url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/conmebol.libertadores/scoreboard' },
    { sport: 'football', leagueHint: 'A-League Men', url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/aus.1/scoreboard' },
    { sport: 'football', leagueHint: 'EFL Championship', url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/eng.2/scoreboard' },
    { sport: 'basketball', leagueHint: 'NBA', url: 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard' },
    { sport: 'basketball', leagueHint: 'WNBA', url: 'https://site.api.espn.com/apis/site/v2/sports/basketball/wnba/scoreboard' },
    { sport: 'tennis', leagueHint: 'ATP Tour', url: 'https://site.api.espn.com/apis/site/v2/sports/tennis/atp/scoreboard' },
    { sport: 'tennis', leagueHint: 'WTA Tour', url: 'https://site.api.espn.com/apis/site/v2/sports/tennis/wta/scoreboard' },
    { sport: 'rugby', leagueHint: 'International Rugby', url: 'https://site.api.espn.com/apis/site/v2/sports/rugby/164205/scoreboard' },
    { sport: 'rugby', leagueHint: 'Six Nations Rugby', url: 'https://site.api.espn.com/apis/site/v2/sports/rugby/180659/scoreboard' },
    { sport: 'motorsports', leagueHint: 'Formula 1', url: 'https://site.api.espn.com/apis/site/v2/sports/racing/f1/scoreboard' },
    { sport: 'combat', leagueHint: 'UFC', url: 'https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard' },
    { sport: 'hockey', leagueHint: 'NHL', url: 'https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/scoreboard' },
    { sport: 'nfl', leagueHint: 'NFL', url: 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard' },
  ];

  function classifyMatchScope(
    sport: LiveSportKey,
    league: string,
    name: string,
  ): 'international' | 'domestic' {
    const hay = `${league} ${name}`.toLowerCase();
    // Explicit domestic / franchise / club competitions always classify as domestic
    if (
      /(domestic|major league|premier league|la liga|serie a|bundesliga|ligue 1|a-league|championship|mls|saudi pro|indian super|europa league|champions league|libertadores|4-day series|president's cup|jay trophy|ranji|sheffield|county|big bash|bbl|ipl|bpl|psl|cpl|super smash|nba|wnba|nfl|nhl)/i.test(
        hay,
      )
    ) {
      return 'domestic';
    }
    if (
      sport === 'motorsports' ||
      sport === 'combat' ||
      sport === 'tennis' ||
      /(tour of|world cup|international|icc|test |odi |t20i|asia cup|nations league|friendly|copa america|euro \d{4}|six nations|olympic|commonwealth|afcon|afc |caf |concacaf|fifa|champions trophy|tri-series|tri nation)/i.test(
        hay,
      )
    ) {
      return 'international';
    }
    // Bilateral national cricket fallback (e.g. Australia v New Zealand)
    if (
      sport === 'cricket' &&
      /\b(australia|new zealand|india|pakistan|bangladesh|england|south africa|sri lanka|west indies|afghanistan|zimbabwe|ireland|scotland|netherlands|nepal|oman|usa|indonesia|philippines)\b/i.test(
        hay,
      ) &&
      !/(women's twenty20|domestic|club|province|army|police|state bank|oil & gas|academy|division|grade)/i.test(hay)
    ) {
      return 'international';
    }
    return 'domestic';
  }

  function normalizeState(raw?: string): 'in' | 'pre' | 'post' {
    const s = String(raw || '').toLowerCase();
    if (s === 'in' || s === 'live') return 'in';
    if (s === 'post' || s === 'final') return 'post';
    return 'pre';
  }

  async function fetchLiveMatchesData(force = false): Promise<NormalizedLiveMatch[]> {
    if (!force && liveMatchesCache && Date.now() - liveMatchesCache.fetchedAt < LIVE_MATCHES_TTL_MS) {
      return liveMatchesCache.matches;
    }
    if (!force && liveMatchesPromise) return liveMatchesPromise;

    liveMatchesPromise = (async () => {
      const byId = new Map<string, NormalizedLiveMatch>();

      const headerTasks = ESPN_HEADER_FEEDS.map(async (feed) => {
        try {
          const r = await fetch(feed.url, {
            headers: { 'User-Agent': 'SSM-TV-LiveScores/1.0' },
            signal: AbortSignal.timeout(6500),
          });
          if (!r.ok) return;
          const data = (await r.json()) as {
            sports?: Array<{
              leagues?: Array<{
                name?: string;
                events?: Array<{
                  id?: string;
                  name?: string;
                  date?: string;
                  status?: string;
                  summary?: string;
                  location?: string;
                  broadcast?: string;
                  link?: string;
                  links?: Array<{ href?: string }>;
                  fullStatus?: {
                    session?: string;
                    summary?: string;
                    longSummary?: string;
                    displayClock?: string;
                    type?: { state?: string; detail?: string; shortDetail?: string; description?: string };
                  };
                  competitors?: Array<{
                    displayName?: string;
                    name?: string;
                    abbreviation?: string;
                    score?: string | number;
                    logo?: string;
                    homeAway?: string;
                    winner?: boolean;
                  }>;
                }>;
              }>;
            }>;
          };

          const leagues = data.sports?.[0]?.leagues || [];
          for (const lg of leagues) {
            const leagueName = String(lg.name || LIVE_SPORT_LABELS[feed.sport]).slice(0, 80);
            for (const ev of lg.events || []) {
              const evId = `${feed.sport}_${String(ev.id || ev.name || '')}`;
              if (!evId || byId.has(evId)) continue;
              const state = normalizeState(ev.fullStatus?.type?.state || ev.status);
              const statusDetail =
                ev.fullStatus?.type?.shortDetail ||
                ev.fullStatus?.type?.description ||
                ev.fullStatus?.type?.detail ||
                ev.summary ||
                (state === 'in' ? 'LIVE' : state === 'post' ? 'Final' : 'Scheduled');
              const sessionPart = ev.fullStatus?.session ? ` · ${ev.fullStatus.session}` : '';
              const summaryText = String(ev.fullStatus?.longSummary || ev.fullStatus?.summary || ev.summary || '').slice(0, 180);
              const teams: NormalizedMatchTeam[] = (ev.competitors || []).slice(0, 4).map((c) => ({
                name: String(c.displayName || c.name || 'TBD').slice(0, 60),
                shortName: String(c.abbreviation || c.displayName || 'TBD').slice(0, 12),
                score: c.score !== undefined && c.score !== null ? String(c.score).slice(0, 32) : '',
                logoUrl: safeHttpUrl(c.logo).slice(0, 512),
                homeAway: String(c.homeAway || ''),
                ...(typeof c.winner === 'boolean' ? { winner: c.winner } : {}),
              }));
              const broadcasts = ev.broadcast ? [String(ev.broadcast).slice(0, 40)] : [];
              const rawMatchUrl = ev.link || ev.links?.[0]?.href || '';
              const matchUrl = safeHttpUrl(rawMatchUrl).slice(0, 512);

              const matchName = String(ev.name || teams.map((t) => t.name).join(' vs ')).slice(0, 120);
              byId.set(evId, {
                id: evId,
                sport: feed.sport,
                sportLabel: LIVE_SPORT_LABELS[feed.sport],
                scope: classifyMatchScope(feed.sport, leagueName, matchName),
                league: leagueName,
                name: matchName,
                state,
                statusText: `${statusDetail}${sessionPart}`.slice(0, 80),
                summary: summaryText,
                date: String(ev.date || ''),
                venue: String(ev.location || '').slice(0, 90),
                broadcasts,
                ...(matchUrl ? { matchUrl } : {}),
                teams,
              });
            }
          }
        } catch {
          // ignore individual feed timeout so remaining sports still load
        }
      });

      const boardTasks = ESPN_SCOREBOARD_FEEDS.map(async (feed) => {
        try {
          const r = await fetch(feed.url, {
            headers: { 'User-Agent': 'SSM-TV-LiveScores/1.0' },
            signal: AbortSignal.timeout(6500),
          });
          if (!r.ok) return;
          const data = (await r.json()) as {
            leagues?: Array<{ name?: string }>;
            events?: Array<{
              id?: string;
              name?: string;
              date?: string;
              links?: Array<{ href?: string }>;
              status?: {
                displayClock?: string;
                type?: { state?: string; shortDetail?: string; description?: string; detail?: string };
              };
              competitions?: Array<{
                venue?: { fullName?: string; address?: { city?: string } };
                broadcasts?: Array<{ names?: string[] }>;
                competitors?: Array<{
                  score?: string | number;
                  homeAway?: string;
                  winner?: boolean;
                  team?: { displayName?: string; shortDisplayName?: string; abbreviation?: string; logo?: string };
                  athlete?: { displayName?: string; shortName?: string; flag?: { href?: string } };
                }>;
              }>;
            }>;
          };

          const leagueName = String(data.leagues?.[0]?.name || feed.leagueHint).slice(0, 80);
          for (const ev of data.events || []) {
            const evId = `${feed.sport}_${String(ev.id || ev.name || '')}`;
            if (!evId || byId.has(evId)) continue;
            const comp = ev.competitions?.[0];
            const state = normalizeState(ev.status?.type?.state);
            const rawDetail =
              ev.status?.type?.shortDetail ||
              ev.status?.type?.description ||
              ev.status?.type?.detail ||
              (state === 'in' ? 'LIVE' : state === 'post' ? 'Final' : 'Scheduled');
            const broadcasts = Array.from(
              new Set(
                (comp?.broadcasts || [])
                  .flatMap((b) => b.names || [])
                  .map((n) => String(n).trim().slice(0, 40))
                  .filter(Boolean),
              ),
            ).slice(0, 3);
            const venueParts = [comp?.venue?.fullName, comp?.venue?.address?.city].filter(Boolean);
            const teams: NormalizedMatchTeam[] = (comp?.competitors || []).slice(0, 4).map((c) => {
              const name = c.team?.displayName || c.athlete?.displayName || 'TBD';
              const short = c.team?.abbreviation || c.team?.shortDisplayName || c.athlete?.shortName || name;
              const logo = c.team?.logo || c.athlete?.flag?.href || '';
              return {
                name: String(name).slice(0, 60),
                shortName: String(short).slice(0, 14),
                score: c.score !== undefined && c.score !== null ? String(c.score).slice(0, 24) : '',
                logoUrl: safeHttpUrl(logo).slice(0, 512),
                homeAway: String(c.homeAway || ''),
                ...(typeof c.winner === 'boolean' ? { winner: c.winner } : {}),
              };
            });

            const matchName = String(ev.name || teams.map((t) => t.name).join(' vs ')).slice(0, 120);
            const matchUrl = safeHttpUrl(ev.links?.[0]?.href || '').slice(0, 512);
            byId.set(evId, {
              id: evId,
              sport: feed.sport,
              sportLabel: LIVE_SPORT_LABELS[feed.sport],
              scope: classifyMatchScope(feed.sport, leagueName, matchName),
              league: leagueName,
              name: matchName,
              state,
              statusText: String(rawDetail).slice(0, 80),
              summary: '',
              date: String(ev.date || ''),
              venue: venueParts.join(', ').slice(0, 90),
              broadcasts,
              ...(matchUrl ? { matchUrl } : {}),
              teams,
            });
          }
        } catch {
          // ignore individual feed timeout
        }
      });

      await Promise.all([...headerTasks, ...boardTasks]);

      const stateOrder: Record<'in' | 'pre' | 'post', number> = { in: 0, pre: 1, post: 2 };
      const all = Array.from(byId.values()).sort((a, b) => {
        const os = stateOrder[a.state] - stateOrder[b.state];
        if (os !== 0) return os;
        // Put international matches first within the same state so major tours like AUS vs NZ appear at top
        if (a.scope !== b.scope) return a.scope === 'international' ? -1 : 1;
        const ta = Date.parse(a.date) || 0;
        const tb = Date.parse(b.date) || 0;
        if (a.state === 'pre') return ta - tb;
        return tb - ta;
      });

      liveMatchesCache = { fetchedAt: Date.now(), matches: all };
      return all;
    })().finally(() => {
      liveMatchesPromise = null;
    });

    return liveMatchesPromise;
  }

  app.get('/api/sports/live-matches', async (req: Request, res: Response) => {
    const force = req.query.refresh === '1';
    if (force && !checkRateLimit(req.ip || 'unknown')) {
      res.status(429).json({ error: 'Too many refresh requests. Please wait a moment.', matches: [] });
      return;
    }
    try {
      const sportFilter = String(req.query.sport || 'all').toLowerCase().trim();
      const stateFilter = String(req.query.state || 'all').toLowerCase().trim();
      const scopeFilter = String(req.query.scope || 'all').toLowerCase().trim();

      const all = await fetchLiveMatchesData(force);
      const countsBySport: Record<string, number> = { all: all.length };
      for (const m of all) {
        countsBySport[m.sport] = (countsBySport[m.sport] || 0) + 1;
      }

      const filtered = all.filter((m) => {
        if (sportFilter !== 'all' && m.sport !== sportFilter) return false;
        if (stateFilter !== 'all' && m.state !== stateFilter) return false;
        if (scopeFilter !== 'all' && m.scope !== scopeFilter) return false;
        return true;
      });

      res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
      res.json({
        fetchedAt: new Date(liveMatchesCache?.fetchedAt || Date.now()).toISOString(),
        total: filtered.length,
        liveCount: all.filter((m) => m.state === 'in').length,
        upcomingCount: all.filter((m) => m.state === 'pre').length,
        finalCount: all.filter((m) => m.state === 'post').length,
        internationalCount: all.filter((m) => m.scope === 'international').length,
        domesticCount: all.filter((m) => m.scope === 'domestic').length,
        countsBySport,
        matches: filtered,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to load live sports scores.',
        matches: [],
      });
    }
  });

  // Smart PlayZ-style auto-verified live match resolver: returns ONLY currently working public sports streams
  interface LiveMatchCandidate {
    id: string;
    name: string;
    country: string;
    tag: string;
    kind: 'live' | 'highlights';
  }

  const LIVE_SPORTS_CANDIDATES: Record<string, LiveMatchCandidate[]> = {
    cricket: [
      { id: 'dd-sports', name: 'DD Sports', country: 'IN', tag: 'India · Live TV', kind: 'live' },
      { id: 'ptv-sports', name: 'PTV Sports', country: 'PK', tag: 'Pakistan · Live TV', kind: 'live' },
      { id: 'a-sports', name: 'A Sports', country: 'PK', tag: 'Pakistan · Live TV', kind: 'live' },
      { id: 'ten-sports-pakistan', name: 'Ten Sports Pakistan', country: 'PK', tag: 'Pakistan · Live TV', kind: 'live' },
      { id: 'm-sports', name: 'M Sports', country: 'PK', tag: 'Pakistan · Cricket TV', kind: 'live' },
      { id: 'cricket-gold', name: 'Cricket Gold', country: 'AU', tag: 'Cricket Highlights', kind: 'highlights' },
    ],
    football: [
      { id: 'bein-sports-xtra', name: 'beIN SPORTS XTRA', country: 'US', tag: 'Global · Live TV', kind: 'live' },
      { id: 'fifa-plus', name: 'FIFA+', country: 'GB', tag: 'Global · Football', kind: 'live' },
      { id: 'dazn', name: 'DAZN', country: 'GB', tag: 'Football · Live', kind: 'live' },
      { id: 'eurovision-sport', name: 'Eurovision Sport', country: 'GB', tag: 'Multi-Sport · Live', kind: 'live' },
    ],
    general: [
      { id: 'dd-sports', name: 'DD Sports', country: 'IN', tag: 'India · Live TV', kind: 'live' },
      { id: 'eurovision-sport', name: 'Eurovision Sport', country: 'GB', tag: 'Multi-Sport · Live', kind: 'live' },
      { id: 'fifa-plus', name: 'FIFA+', country: 'GB', tag: 'Global · Football', kind: 'live' },
      { id: 'red-bull-tv', name: 'Red Bull TV', country: '', tag: 'Live Sports', kind: 'live' },
      { id: 'a-sports', name: 'A Sports', country: 'PK', tag: 'Pakistan · Sports', kind: 'live' },
    ],
  };

  const liveMatchStreamCache = new Map<string, { expiresAt: number; payload: Record<string, unknown> }>();

  app.get('/api/sports/live-match-stream', async (req: Request, res: Response) => {
    try {
      const sportRaw = String(req.query.sport || 'cricket').toLowerCase().trim();
      const sport = sportRaw === 'football' ? 'football' : sportRaw === 'cricket' ? 'cricket' : 'general';
      const matchName = String(req.query.match || '').trim().slice(0, 140);
      const league = String(req.query.league || '').trim().slice(0, 140);
      const fresh = req.query.fresh === '1';

      const hay = `${matchName} ${league}`.toLowerCase();
      const preferIn = /(india|\bind\b|bcci|ipl|ranji|vijay hazare)/i.test(hay);
      const preferPk = /(pakistan|\bpak\b|psl|president's cup|pcb)/i.test(hay);
      const preferAu = /(australia|big bash|bbl|cricket australia)/i.test(hay);
      const regionKey = preferPk ? 'pk' : preferIn ? 'in' : preferAu ? 'au' : 'any';
      const cacheKey = `v2|${sport}|${regionKey}`;

      if (!fresh) {
        const hit = liveMatchStreamCache.get(cacheKey);
        if (hit && hit.expiresAt > Date.now()) {
          res.setHeader('Cache-Control', 'public, max-age=30');
          res.json({
            ...hit.payload,
            matchName: matchName || null,
            league: league || null,
            cached: true,
          });
          return;
        }
      }

      const pool = LIVE_SPORTS_CANDIDATES[sport] || LIVE_SPORTS_CANDIDATES.general;
      const results = await Promise.all(
        pool.map(async (cand) => {
          try {
            const probe = await resolveAndProbeChannel({
              name: cand.name,
              country: cand.country,
              fresh,
            });
            const corsServers = probe.servers.filter((s) => s.corsAllowed);
            const usable = corsServers.length > 0 ? corsServers : probe.servers;
            if (!usable.length) return null;
            const best = usable[0];
            return {
              cand,
              corsAllowed: corsServers.length > 0,
              latencyMs: best.lastLatencyMs && best.lastLatencyMs > 0 ? Math.round(best.lastLatencyMs) : 9999,
              best,
              allUsable: usable,
            };
          } catch {
            return null;
          }
        }),
      );

      const working = results.filter((r): r is NonNullable<typeof r> => r !== null);
      working.sort((a, b) => {
        // 1. Direct CORS-playable streams always beat relay-only
        if (a.corsAllowed !== b.corsAllowed) return a.corsAllowed ? -1 : 1;
        // 2. Real LIVE TV broadcast channels strictly beat highlights/archive channels (like Cricket Gold)
        if (a.cand.kind !== b.cand.kind) return a.cand.kind === 'live' ? -1 : 1;
        // 3. Regional preference for the match's home broadcaster when both are live & CORS-OK
        const boostA =
          (preferIn && a.cand.country === 'IN' ? -900 : 0) +
          (preferPk && a.cand.country === 'PK' ? -900 : 0) +
          (preferAu && a.cand.country === 'AU' ? -300 : 0) +
          (sport === 'football' && (a.cand.id === 'bein-sports-xtra' || a.cand.id === 'fifa-plus') ? -600 : 0);
        const boostB =
          (preferIn && b.cand.country === 'IN' ? -900 : 0) +
          (preferPk && b.cand.country === 'PK' ? -900 : 0) +
          (preferAu && b.cand.country === 'AU' ? -300 : 0) +
          (sport === 'football' && (b.cand.id === 'bein-sports-xtra' || b.cand.id === 'fifa-plus') ? -600 : 0);
        return a.latencyMs + boostA - (b.latencyMs + boostB);
      });

      const channels = working.map((w, idx) => ({
        id: w.cand.id,
        name: w.cand.name,
        countryCode: w.cand.country,
        tag: w.cand.tag,
        kind: w.cand.kind,
        corsAllowed: w.corsAllowed,
        latencyMs: w.latencyMs === 9999 ? null : w.latencyMs,
        quality: w.best.quality || 'Auto',
        serverCount: w.allUsable.length,
        primaryServerId: `live-auto-${idx + 1}`,
      }));

      // Flatten into a single auto-failover playlist: Server 1 = fastest live channel, Server 2 = next live channel...
      const servers: Array<Record<string, unknown>> = [];
      let slot = 1;
      working.forEach((w, idx) => {
        servers.push({
          ...w.best,
          id: `live-auto-${idx + 1}`,
          serverSlot: slot,
          serverName: w.cand.name,
          priority: slot,
          channelRefId: w.cand.id,
          channelRefName: w.cand.name,
        });
        slot += 1;
      });
      // Add secondary backup streams from working channels (up to 8 total) for deep resilience
      working.forEach((w) => {
        w.allUsable.slice(1, 2).forEach((extra) => {
          if (servers.length >= 8) return;
          servers.push({
            ...extra,
            id: `live-auto-bak-${slot}`,
            serverSlot: slot,
            serverName: `${w.cand.name} Backup`,
            priority: slot,
            channelRefId: w.cand.id,
            channelRefName: w.cand.name,
          });
          slot += 1;
        });
      });

      const payload = {
        sport,
        playable: servers.length > 0,
        checkedAt: new Date().toISOString(),
        bestChannel: channels[0] || null,
        channels,
        servers,
      };

      if (servers.length > 0) {
        liveMatchStreamCache.set(cacheKey, {
          expiresAt: Date.now() + 90_000,
          payload,
        });
      }

      res.setHeader('Cache-Control', 'public, max-age=30');
      res.json({
        ...payload,
        matchName: matchName || null,
        league: league || null,
        cached: false,
      });
    } catch (err) {
      res.status(500).json({
        playable: false,
        channels: [],
        servers: [],
        error: err instanceof Error ? err.message : 'Unable to resolve live match streams.',
      });
    }
  });

  // Live Smart TV / Android TV M3U playlist endpoint (works both as direct file download and pasteable IPTV URL)
  const tvPlaylistCache = new Map<string, { builtAt: number; body: string; count: number }>();
  const TV_PLAYLIST_TTL_MS = 15 * 60 * 1000;

  const isKolkataBengaliChannel = (ch: IptvChannelRaw): boolean => {
    if (ch.country !== 'IN') return false;
    const hay = `${ch.name} ${ch.id} ${(ch.alt_names || []).join(' ')}`.toLowerCase();
    return /(bangla|bengali|kolkata|calcutta|jalsha|aath|r\s*plus|24\s*ghanta|dhoom|rongeen|tolly|sangeet|khushboo|rupasi|raatdin)/i.test(
      hay,
    );
  };

  app.get('/api/tv/playlist.m3u', async (req: Request, res: Response) => {
    if (!checkRateLimit(req.ip || 'unknown')) {
      res.status(429).type('text/plain').send('#EXTM3U\n# Too many requests. Please wait a moment.\n');
      return;
    }
    try {
      const rawGroup = String(req.query.group || 'all').toLowerCase().trim();
      const allowedGroups = new Set([
        'all',
        'bangladesh',
        'kolkata',
        'movies',
        'sports',
        'cricket',
        'football',
        'other-sports',
        'india',
      ]);
      const group = allowedGroups.has(rawGroup) ? rawGroup : 'all';
      const asDownload = req.query.download === '1';

      let cached = tvPlaylistCache.get(group);
      if (!cached || Date.now() - cached.builtAt > TV_PLAYLIST_TTL_MS) {
        const catalog = await loadCatalogCache();
        const sanitizeAttr = (v: string) => v.replace(/[\r\n"]+/g, ' ').trim();
        const sanitizeName = (v: string) => v.replace(/[\r\n,]+/g, ' ').trim();
        const sanitizeOpt = (v: string) => v.replace(/[\r\n]+/g, '').trim();

        const pickBestStream = (chId: string): DiscoveredStreamCandidate | null => {
          const list = catalog.streamsByChannel.get(chId);
          if (!list || list.length === 0) return null;
          const valid = list.filter((s) => /^https?:\/\/.+/i.test(s.url));
          if (!valid.length) return null;
          valid.sort((a, b) => {
            const httpsA = a.url.startsWith('https://') ? 1 : 0;
            const httpsB = b.url.startsWith('https://') ? 1 : 0;
            if (httpsA !== httpsB) return httpsB - httpsA;
            return qualityScore(b.quality) - qualityScore(a.quality);
          });
          return valid[0];
        };

        const entries: Array<{ groupTitle: string; name: string; id: string; logo: string; stream: DiscoveredStreamCandidate; priority: number }> = [];
        const seenUrl = new Set<string>();
        const groupCounts = new Map<string, number>();

        const MAX_BY_GROUP: Record<string, number> = {
          'Bangladesh TV': 80,
          'Kolkata & Bengali TV': 80,
          'Indian Movies': 80,
          'Cricket Servers': 60,
          'Football Servers': 80,
          'Other Sports Servers': 60,
          'Live Sports': 80,
          'Indian TV': 80,
          'Global News': 30,
        };

        const pushEntry = (ch: IptvChannelRaw, groupTitle: string, priority: number) => {
          if (ch.is_nsfw || ch.closed) return;
          const stream = pickBestStream(ch.id);
          if (!stream || seenUrl.has(stream.url)) return;
          const curCount = groupCounts.get(groupTitle) || 0;
          if (curCount >= (MAX_BY_GROUP[groupTitle] || 80)) return;
          seenUrl.add(stream.url);
          groupCounts.set(groupTitle, curCount + 1);
          entries.push({
            groupTitle,
            name: sanitizeName(ch.name),
            id: sanitizeAttr(ch.id),
            logo: sanitizeAttr(catalog.logoByChannel.get(ch.id) || ''),
            stream,
            priority,
          });
        };

        for (const ch of catalog.channels) {
          const cats = ch.categories || [];
          const isBD = ch.country === 'BD';
          const isIN = ch.country === 'IN';
          const isKolkata = isKolkataBengaliChannel(ch);
          const isMovie = cats.includes('movies');
          const isNews = cats.includes('news');
          const isSport = isSportChannelRaw(ch);
          const sportBucket = isSport
            ? classifySportBucket({
                name: ch.name,
                broadcaster: ch.network || ch.owners?.[0],
                website: ch.website,
                country: ch.country,
              })
            : null;
          const sportGroupLabel =
            sportBucket === 'cricket'
              ? 'Cricket Servers'
              : sportBucket === 'football'
                ? 'Football Servers'
                : 'Other Sports Servers';

          if (group === 'bangladesh') {
            if (isBD) pushEntry(ch, 'Bangladesh TV', 1);
            continue;
          }
          if (group === 'kolkata') {
            if (isKolkata) pushEntry(ch, 'Kolkata & Bengali TV', 1);
            continue;
          }
          if (group === 'movies') {
            if (isIN && isMovie) pushEntry(ch, 'Indian Movies', 1);
            continue;
          }
          if (group === 'cricket') {
            if (isSport && sportBucket === 'cricket') {
              pushEntry(ch, 'Cricket Servers', 1);
            }
            continue;
          }
          if (group === 'football') {
            if (isSport && sportBucket === 'football') {
              pushEntry(ch, 'Football Servers', 1);
            }
            continue;
          }
          if (group === 'other-sports') {
            if (isSport && sportBucket !== 'cricket' && sportBucket !== 'football') {
              pushEntry(ch, 'Other Sports Servers', 1);
            }
            continue;
          }
          if (group === 'sports') {
            if (isSport && ['BD', 'IN', 'PK', 'GB', 'AU', 'ZA', 'NZ', 'AE', 'QA', 'US', 'FR', 'ES', 'DE', 'IT'].includes(ch.country)) {
              pushEntry(ch, sportGroupLabel, sportBucket === 'cricket' ? 1 : sportBucket === 'football' ? 2 : 3);
            }
            continue;
          }
          if (group === 'india') {
            if (isIN) pushEntry(ch, isKolkata ? 'Kolkata & Bengali TV' : isMovie ? 'Indian Movies' : 'Indian TV', isKolkata ? 1 : isMovie ? 2 : 3);
            continue;
          }

          // 'all' group: curated Smart TV playlist split by Cricket / Football / Other Sports
          if (isBD) pushEntry(ch, 'Bangladesh TV', 1);
          else if (isKolkata) pushEntry(ch, 'Kolkata & Bengali TV', 2);
          else if (isIN && isMovie) pushEntry(ch, 'Indian Movies', 3);
          else if (isSport && ['BD', 'IN', 'PK', 'GB', 'AU', 'ZA', 'NZ', 'AE', 'QA', 'US', 'FR', 'ES', 'DE', 'IT'].includes(ch.country)) {
            pushEntry(ch, sportGroupLabel, sportBucket === 'cricket' ? 4 : sportBucket === 'football' ? 5 : 6);
          } else if (isIN && (isNews || cats.includes('entertainment') || cats.includes('kids') || cats.includes('music'))) {
            pushEntry(ch, 'Indian TV', 7);
          } else if (isNews && ['GB', 'US', 'QA', 'DE', 'FR', 'TR', 'PK'].includes(ch.country)) {
            pushEntry(ch, 'Global News', 8);
          }
        }

        entries.sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));

        const lines: string[] = ['#EXTM3U'];
        for (const e of entries) {
          const logoAttr = e.logo ? ` tvg-logo="${e.logo}"` : '';
          lines.push(`#EXTINF:-1 tvg-id="${e.id}"${logoAttr} group-title="${e.groupTitle}",${e.name}`);
          if (e.stream.userAgent) {
            lines.push(`#EXTVLCOPT:http-user-agent=${sanitizeOpt(e.stream.userAgent)}`);
          }
          if (e.stream.referer) {
            lines.push(`#EXTVLCOPT:http-referrer=${sanitizeOpt(e.stream.referer)}`);
          }
          lines.push(e.stream.url);
        }

        cached = { builtAt: Date.now(), body: lines.join('\n') + '\n', count: entries.length };
        tvPlaylistCache.set(group, cached);
      }

      const fileSuffix = group === 'all' ? 'live' : group;
      res.setHeader('Content-Type', 'audio/x-mpegurl; charset=utf-8');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.setHeader('X-SSM-TV-Channels', String(cached.count));
      res.setHeader(
        'Content-Disposition',
        `${asDownload ? 'attachment' : 'inline'}; filename="ssm-tv-${fileSuffix}.m3u"`,
      );
      res.status(200).send(cached.body);
    } catch (err) {
      res.status(502).type('text/plain').send(
        `#EXTM3U\n# Unable to generate SSM TV playlist: ${err instanceof Error ? err.message : 'Unknown error'}\n`,
      );
    }
  });

  // Serve compliant Web App Manifest with the right MIME type in both dev and production
  app.get('/manifest.webmanifest', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({
      id: '/',
      name: 'SSM TV',
      short_name: 'SSM TV',
      description:
        'Live TV streaming directory and broadcaster player for Bangladesh, India, and international channels.',
      theme_color: '#090b10',
      background_color: '#090b10',
      display: 'standalone',
      orientation: 'any',
      start_url: '/',
      scope: '/',
      icons: [
        {
          src: '/pwa-192x192.png',
          sizes: '192x192',
          type: 'image/png',
          purpose: 'any',
        },
        {
          src: '/pwa-512x512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'any',
        },
        {
          src: '/pwa-maskable-512x512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'maskable',
        },
      ],
    });
  });

  if (isProduction) {
    const staticDir = fs.existsSync(path.join(__dirname, 'index.html'))
      ? __dirname
      : path.resolve(__dirname, 'dist');
    app.use(express.static(staticDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  } else {
    // Minimal pass-through Service Worker in dev/preview so Chrome fires beforeinstallprompt
    app.get('/sw.js', (_req: Request, res: Response) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Service-Worker-Allowed', '/');
      res.setHeader('Cache-Control', 'no-store');
      res.send(
        `self.addEventListener('install', () => { self.skipWaiting(); });\n` +
          `self.addEventListener('activate', (event) => { event.waitUntil(self.clients.claim()); });\n` +
          `self.addEventListener('fetch', () => {});\n`,
      );
    });
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  // Global JSON error handler (catches malformed JSON and unexpected route errors safely)
  app.use((err: unknown, _req: Request, res: Response, next: (e?: unknown) => void) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const status =
      typeof err === 'object' && err !== null && 'status' in err && typeof (err as { status?: unknown }).status === 'number'
        ? (err as { status: number }).status
        : 500;
    const isParseError =
      err instanceof SyntaxError && status === 400;
    if (isParseError) {
      res.status(400).json({ error: 'Invalid request format.' });
      return;
    }
    console.error('SSM TV server error:', err instanceof Error ? err.message : 'Unknown error');
    res.status(status >= 400 && status < 600 ? status : 500).json({
      error: status === 413 ? 'Request body is too large.' : 'Unable to process request right now.',
    });
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SSM TV server running on http://0.0.0.0:${PORT}`);
  });
}

process.on('unhandledRejection', (reason) => {
  console.error('SSM TV unhandled rejection:', reason instanceof Error ? reason.message : 'Unknown reason');
});

startServer().catch((err) => {
  console.error('Failed to start SSM TV server:', err);
  process.exit(1);
});
