import React, { useMemo, useState } from 'react';
import { doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  DownloadCloud,
  ExternalLink,
  FileText,
  Globe,
  Loader2,
  Play,
  Radio,
  RefreshCw,
  Search,
  ShieldAlert,
  Upload,
  XCircle,
} from 'lucide-react';
import { ChannelLogo } from '../../components/ChannelLogo';
import { useCatalog } from '../../context/CatalogContext';
import {
  CATEGORY_MAP_FROM_IPTV,
  COUNTRY_CODE_BY_ID,
  COUNTRY_ID_BY_CODE,
  GLOBAL_COUNTRIES,
  countryCodeToFlag,
} from '../../lib/countryFlags';
import { db } from '../../lib/firebase';
import {
  formatStatusLabel,
  isValidHttpUrl,
  sanitizeUrlForHref,
  slugifyId,
  validateStreamViaServer,
} from '../../lib/validators';
import type {
  ChannelStatus,
  ChannelStreamFormat,
  DiscoveredChannel,
  ParsedM3UEntry,
  ServerStatus,
  StreamProtocol,
  StreamValidationResponse,
} from '../../types/tv';

type ImportMode = 'discover' | 'playlist' | 'custom_m3u';

interface BackupServerEntry {
  slot: number;
  serverName: string;
  url: string;
  protocol: StreamProtocol;
  quality: string;
  userAgent: string;
  referer: string;
  valid: boolean;
  status: ServerStatus;
  httpStatus?: number | null;
  corsAllowed?: boolean;
  latencyMs?: number;
  message: string;
  checkedAt?: string;
}

interface CandidateRow {
  rowKey: string;
  id: string;
  name: string;
  broadcaster: string;
  countryCode: string;
  countryId: string;
  countryName: string;
  categoryId: string;
  categoryName: string;
  language: string;
  logoUrl: string;
  officialWebsiteUrl: string;
  streamUrl: string;
  protocol: ChannelStreamFormat;
  quality: string;
  userAgent: string;
  referer: string;
  backupStreams?: BackupServerEntry[];
  source: DiscoveredChannel['source'];
  validation?: StreamValidationResponse;
  checking?: boolean;
}

function safeId(raw: string, maxLen = 72): string {
  const cleaned = raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen);
  return cleaned || `ch-${Date.now().toString(36)}`;
}

function sanitizeSafeUrl(url: string, maxLen = 512): string {
  const trimmed = (url || '').trim();
  if (!trimmed) return '';
  if (!isValidHttpUrl(trimmed)) return '';
  return trimmed.slice(0, maxLen);
}

function mapCategory(raw: string, fallbackCategories: Array<{ id: string; name: string }>) {
  const lower = (raw || '').toLowerCase().trim();
  if (CATEGORY_MAP_FROM_IPTV[lower]) {
    return CATEGORY_MAP_FROM_IPTV[lower];
  }
  const match = fallbackCategories.find(
    (c) => lower.includes(c.name.toLowerCase()) || lower.includes(c.id.toLowerCase()),
  );
  if (match) return { id: match.id, name: match.name };
  if (lower.includes('news')) return { id: 'news', name: 'News' };
  if (lower.includes('sport')) return { id: 'sports', name: 'Sports' };
  if (lower.includes('movie') || lower.includes('cinema') || lower.includes('film')) {
    return { id: 'movies', name: 'Movies' };
  }
  if (lower.includes('music')) return { id: 'music', name: 'Music' };
  if (lower.includes('kid') || lower.includes('cartoon') || lower.includes('child')) {
    return { id: 'kids', name: 'Kids' };
  }
  if (lower.includes('islam')) return { id: 'islamic', name: 'Islamic' };
  if (lower.includes('relig')) return { id: 'religious', name: 'Religious' };
  if (lower.includes('doc')) return { id: 'documentary', name: 'Documentary' };
  if (lower.includes('edu')) return { id: 'educational', name: 'Educational' };
  if (lower.includes('busin') || lower.includes('financ')) return { id: 'business', name: 'Business' };
  if (lower.includes('entertain')) return { id: 'entertainment', name: 'Entertainment' };
  return { id: 'general-entertainment', name: 'General Entertainment' };
}

export const AdminImport: React.FC = () => {
  const {
    countries,
    categories,
    dbChannels,
    totalGlobalCatalogCount,
    totalStreamsIndexed,
    discoveryLoading,
    refreshDiscovery,
  } = useCatalog();

  const [mode, setMode] = useState<ImportMode>('discover');
  const [countryCode, setCountryCode] = useState('BD');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [includePlaylist, setIncludePlaylist] = useState(true);
  const [limitCount, setLimitCount] = useState(60);

  const [m3uUrl, setM3uUrl] = useState('');
  const [m3uText, setM3uText] = useState('');
  const [m3uCountryId, setM3uCountryId] = useState('bangladesh');

  const [candidates, setCandidates] = useState<CandidateRow[]>([]);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [hideDuplicates, setHideDuplicates] = useState(false);
  const [updateExisting, setUpdateExisting] = useState(false);

  const [loadingFetch, setLoadingFetch] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifyProgress, setVerifyProgress] = useState<{ done: number; total: number } | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'ok' | 'error' | 'info'; text: string } | null>(
    null,
  );

  // Map existing Firestore channels for duplicate detection
  const existingMaps = useMemo(() => {
    const byId = new Set<string>();
    const byNormNameCountry = new Set<string>();
    for (const ch of dbChannels) {
      byId.add(ch.id);
      byNormNameCountry.add(`${ch.name.toLowerCase().trim()}_${ch.countryId}`);
    }
    return { byId, byNormNameCountry };
  }, [dbChannels]);

  const isDuplicate = (row: CandidateRow) =>
    existingMaps.byId.has(row.id) ||
    existingMaps.byNormNameCountry.has(`${row.name.toLowerCase().trim()}_${row.countryId}`);

  const visibleCandidates = useMemo(() => {
    if (!hideDuplicates) return candidates;
    return candidates.filter((c) => !isDuplicate(c));
  }, [candidates, hideDuplicates, existingMaps]);

  const countryOptions = useMemo(() => {
    return GLOBAL_COUNTRIES.filter((c) => c.code && c.code.length === 2 && c.code !== 'INT' && c.code !== 'OTH');
  }, []);

  const handleDiscover = async () => {
    setLoadingFetch(true);
    setStatusMessage(null);
    setSelectedKeys(new Set());
    try {
      const params = new URLSearchParams();
      if (countryCode && countryCode !== 'ALL') params.set('country', countryCode);
      if (categoryFilter) params.set('category', categoryFilter);
      if (searchQuery.trim()) params.set('q', searchQuery.trim());
      if (includePlaylist) params.set('includePlaylist', '1');
      params.set('limit', String(limitCount));

      const res = await fetch(`/api/catalog/discover?${params.toString()}`);
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
        throw new Error(err.error || err.message || `Catalog API returned HTTP ${res.status}.`);
      }
      const payload = (await res.json()) as { channels: DiscoveredChannel[]; totalMatched?: number };
      const rows: CandidateRow[] = (payload.channels || []).map((item, idx) => {
        const mappedCat = mapCategory(item.categoryRaw, categories);
        const mappedCountryId = COUNTRY_ID_BY_CODE[item.countryCode.toUpperCase()] || 'other-countries';
        const cid = safeId(item.id || `${item.name}-${item.countryCode}`);
        return {
          rowKey: `${cid}_${idx}`,
          id: cid,
          name: item.name.slice(0, 120),
          broadcaster: (item.broadcaster || item.name).slice(0, 120),
          countryCode: (item.countryCode || '').toUpperCase(),
          countryId: mappedCountryId,
          countryName: (item.countryName || 'International').slice(0, 80),
          categoryId: mappedCat.id,
          categoryName: mappedCat.name,
          language: (item.language || 'International').slice(0, 60),
          logoUrl: sanitizeSafeUrl(item.logoUrl, 512),
          officialWebsiteUrl: sanitizeSafeUrl(item.officialWebsiteUrl, 512),
          streamUrl: sanitizeSafeUrl(item.streamUrl, 1024),
          protocol: item.streamUrl ? (item.protocol === 'NONE' ? 'HLS' : item.protocol) : 'NONE',
          quality: (item.quality || 'Auto').slice(0, 32),
          userAgent: (item.userAgent || '').slice(0, 256),
          referer: sanitizeSafeUrl(item.referer, 512),
          source: item.source,
          ...(item.streams && item.streams.length > 0
            ? {
                backupStreams: item.streams.slice(0, 5).map((st, sIdx) => ({
                  slot: sIdx + 1,
                  serverName: `Server ${sIdx + 1}`,
                  url: sanitizeSafeUrl(st.url, 1024),
                  protocol: st.protocol || 'HLS',
                  quality: (st.quality || 'Auto').slice(0, 32),
                  userAgent: (st.userAgent || '').slice(0, 256),
                  referer: sanitizeSafeUrl(st.referer || '', 512),
                  valid: false,
                  status: 'unchecked' as ServerStatus,
                  message: 'Not checked yet',
                })),
              }
            : {}),
        };
      });

      setCandidates(rows);
      setStatusMessage({
        type: 'info',
        text: `Loaded ${rows.length} candidate entries from IPTV-org${
          typeof payload.totalMatched === 'number' ? ` (${payload.totalMatched.toLocaleString()} total matched)` : ''
        }. Preview and verify before publishing.`,
      });
    } catch (error) {
      setStatusMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to load catalog metadata.',
      });
    } finally {
      setLoadingFetch(false);
    }
  };

  const handleRefreshCatalog = async () => {
    setStatusMessage(null);
    const res = await refreshDiscovery(true);
    if (res) {
      setStatusMessage({
        type: 'ok',
        text: `Refreshed global catalog: ${res.totalChannels.toLocaleString()} channels and ${res.totalStreamsIndexed.toLocaleString()} stream links indexed. Manually configured Firestore channels were preserved.`,
      });
    } else {
      setStatusMessage({ type: 'error', text: 'Unable to refresh catalog metadata right now.' });
    }
  };

  const handleDiscoverAndVerify = async () => {
    setLoadingFetch(true);
    setStatusMessage(null);
    setSelectedKeys(new Set());
    try {
      const res = await fetch('/api/catalog/discover-and-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          country: countryCode === 'ALL' ? 'BD' : countryCode,
          category: categoryFilter || undefined,
          limit: Math.min(20, Math.max(5, limitCount)),
          httpsOnly: true,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || `Auto-verify endpoint returned HTTP ${res.status}.`);
      }
      const payload = (await res.json()) as {
        checkedCount: number;
        playableCount: number;
        results: Array<{
          id: string;
          name: string;
          broadcaster: string;
          countryCode: string;
          countryName: string;
          categoryRaw: string;
          language: string;
          logoUrl: string;
          officialWebsiteUrl: string;
          hasPlayableStream: boolean;
          status: ChannelStatus;
          statusReason: string;
          verifiedServers: Array<{
            slot: number;
            serverName: string;
            url: string;
            protocol: StreamProtocol;
            quality: string;
            userAgent: string;
            referer: string;
            httpStatus: number | null;
            corsAllowed?: boolean;
            latencyMs: number;
            qualityVariants?: string[];
            message: string;
            checkedAt: string;
          }>;
          failedServers: Array<{
            url: string;
            status: ServerStatus;
            httpStatus: number | null;
            message: string;
          }>;
        }>;
      };

      const rows: CandidateRow[] = (payload.results || []).map((item, idx) => {
        const mappedCat = mapCategory(item.categoryRaw, categories);
        const mappedCountryId = COUNTRY_ID_BY_CODE[item.countryCode.toUpperCase()] || 'other-countries';
        const cid = safeId(item.id || `${item.name}-${item.countryCode}`);
        const primary = item.verifiedServers[0];
        const firstFail = item.failedServers[0];
        const backupStreams: BackupServerEntry[] = item.verifiedServers.slice(0, 5).map((vs, sIdx) => ({
          slot: sIdx + 1,
          serverName: `Server ${sIdx + 1}`,
          url: sanitizeSafeUrl(vs.url, 1024),
          protocol: vs.protocol || 'HLS',
          quality: (vs.quality || 'Auto').slice(0, 32),
          userAgent: (vs.userAgent || '').slice(0, 256),
          referer: sanitizeSafeUrl(vs.referer, 512),
          valid: true,
          status: 'online',
          httpStatus: vs.httpStatus,
          corsAllowed: vs.corsAllowed,
          latencyMs: vs.latencyMs,
          message: vs.message,
          checkedAt: vs.checkedAt,
        }));

        return {
          rowKey: `${cid}_av_${idx}`,
          id: cid,
          name: item.name.slice(0, 120),
          broadcaster: (item.broadcaster || item.name).slice(0, 120),
          countryCode: item.countryCode.toUpperCase(),
          countryId: mappedCountryId,
          countryName: item.countryName.slice(0, 80),
          categoryId: mappedCat.id,
          categoryName: mappedCat.name,
          language: (item.language || 'International').slice(0, 60),
          logoUrl: sanitizeSafeUrl(item.logoUrl, 512),
          officialWebsiteUrl: sanitizeSafeUrl(item.officialWebsiteUrl, 512),
          streamUrl: primary ? sanitizeSafeUrl(primary.url, 1024) : sanitizeSafeUrl(firstFail?.url || '', 1024),
          protocol: primary ? primary.protocol : firstFail ? 'HLS' : 'NONE',
          quality: primary?.quality || 'Auto',
          userAgent: primary?.userAgent || '',
          referer: primary?.referer || '',
          backupStreams,
          source: 'iptv-org-streams',
          validation: {
            valid: item.hasPlayableStream,
            status: (primary ? 'online' : firstFail?.status || 'no_stream') as StreamValidationResponse['status'],
            detectedProtocol: primary ? primary.protocol : 'UNKNOWN',
            httpStatus: primary?.httpStatus ?? firstFail?.httpStatus ?? null,
            contentType: '',
            corsAllowed: primary?.corsAllowed,
            latencyMs: primary?.latencyMs || 0,
            isLiveHint: Boolean(primary),
            drmDetected: firstFail?.status === 'drm_protected',
            qualityVariants: primary?.qualityVariants || [],
            finalUrl: primary?.url || firstFail?.url || '',
            message: item.statusReason,
            checkedAt: primary?.checkedAt || new Date().toISOString(),
          },
        };
      });

      setCandidates(rows);
      setSelectedKeys(new Set(rows.filter((r) => r.validation?.valid).map((r) => r.rowKey)));
      setStatusMessage({
        type: 'ok',
        text: `Checked ${payload.checkedCount} channels with candidate HTTPS streams: ${payload.playableCount} passed live verification and are pre-selected with verified backup servers.`,
      });
    } catch (error) {
      setStatusMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Auto-verify discovery failed.',
      });
    } finally {
      setLoadingFetch(false);
    }
  };

  const handleLoadPlaylist = async () => {
    setLoadingFetch(true);
    setStatusMessage(null);
    setSelectedKeys(new Set());
    try {
      const code = countryCode === 'ALL' ? 'index' : countryCode.toLowerCase();
      const res = await fetch(`/api/catalog/playlist?country=${encodeURIComponent(code)}`);
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
        throw new Error(err.error || err.message || `Playlist endpoint returned HTTP ${res.status}.`);
      }
      const payload = (await res.json()) as { entries: ParsedM3UEntry[] };
      const selectedCountry = GLOBAL_COUNTRIES.find((c) => c.code.toLowerCase() === code);
      const rows: CandidateRow[] = (payload.entries || []).slice(0, limitCount).map((entry, idx) => {
        const mappedCat = mapCategory(entry.groupTitle, categories);
        const cCode = selectedCountry ? selectedCountry.code : '';
        const cId = selectedCountry ? selectedCountry.id : 'international';
        const cName = selectedCountry ? selectedCountry.name : 'International';
        const cid = safeId(entry.tvgId || `${entry.cleanName}-${cCode || 'int'}`);
        return {
          rowKey: `${cid}_${idx}`,
          id: cid,
          name: (entry.cleanName || entry.name).slice(0, 120),
          broadcaster: (entry.cleanName || entry.name).slice(0, 120),
          countryCode: cCode,
          countryId: cId,
          countryName: cName,
          categoryId: mappedCat.id,
          categoryName: mappedCat.name,
          language: cName === 'Bangladesh' ? 'Bengali' : cName === 'India' ? 'Hindi / English' : 'International',
          logoUrl: sanitizeSafeUrl(entry.logoUrl, 512),
          officialWebsiteUrl: '',
          streamUrl: sanitizeSafeUrl(entry.streamUrl, 1024),
          protocol: entry.protocol || 'HLS',
          quality: (entry.quality || 'Auto').slice(0, 32),
          userAgent: (entry.userAgent || '').slice(0, 256),
          referer: sanitizeSafeUrl(entry.referer, 512),
          source: 'iptv-org-playlist',
        };
      });

      setCandidates(rows);
      setStatusMessage({
        type: 'info',
        text: `Loaded ${rows.length} entries from public IPTV-org playlist (${code.toUpperCase()}.m3u). These entries are unverified — verify stream health and authorization rights before publishing.`,
      });
    } catch (error) {
      setStatusMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to load public playlist.',
      });
    } finally {
      setLoadingFetch(false);
    }
  };

  const handleParseCustomM3U = async () => {
    setLoadingFetch(true);
    setStatusMessage(null);
    setSelectedKeys(new Set());
    try {
      if (!m3uUrl.trim() && !m3uText.trim()) {
        throw new Error('Provide either a public M3U playlist URL or paste raw M3U content.');
      }
      const res = await fetch('/api/catalog/parse-m3u', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: m3uUrl.trim() || undefined,
          content: m3uText.trim() || undefined,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
        throw new Error(err.error || err.message || `Parser returned HTTP ${res.status}.`);
      }
      const payload = (await res.json()) as { entries: ParsedM3UEntry[] };
      const targetCountry =
        countries.find((c) => c.id === m3uCountryId) ||
        GLOBAL_COUNTRIES.find((c) => c.id === m3uCountryId) ||
        GLOBAL_COUNTRIES[GLOBAL_COUNTRIES.length - 1];
      const cCode = targetCountry.code || COUNTRY_CODE_BY_ID[targetCountry.id] || '';

      const rows: CandidateRow[] = (payload.entries || []).slice(0, 250).map((entry, idx) => {
        const mappedCat = mapCategory(entry.groupTitle, categories);
        const cid = safeId(entry.tvgId || `${entry.cleanName}-${targetCountry.id}`);
        return {
          rowKey: `${cid}_${idx}`,
          id: cid,
          name: (entry.cleanName || entry.name).slice(0, 120),
          broadcaster: (entry.cleanName || entry.name).slice(0, 120),
          countryCode: cCode,
          countryId: targetCountry.id,
          countryName: targetCountry.name,
          categoryId: mappedCat.id,
          categoryName: mappedCat.name,
          language: 'International',
          logoUrl: sanitizeSafeUrl(entry.logoUrl, 512),
          officialWebsiteUrl: '',
          streamUrl: sanitizeSafeUrl(entry.streamUrl, 1024),
          protocol: entry.protocol || 'HLS',
          quality: (entry.quality || 'Auto').slice(0, 32),
          userAgent: (entry.userAgent || '').slice(0, 256),
          referer: sanitizeSafeUrl(entry.referer, 512),
          source: 'm3u-import',
        };
      });

      setCandidates(rows);
      setStatusMessage({
        type: 'info',
        text: `Parsed ${rows.length} entries from custom M3U playlist. Verify each stream before publishing.`,
      });
    } catch (error) {
      setStatusMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to parse M3U playlist.',
      });
    } finally {
      setLoadingFetch(false);
    }
  };

  const toggleSelect = (rowKey: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(rowKey)) next.delete(rowKey);
      else next.add(rowKey);
      return next;
    });
  };

  const selectAllVisible = () => {
    setSelectedKeys(new Set(visibleCandidates.map((r) => r.rowKey)));
  };

  const clearSelection = () => setSelectedKeys(new Set());

  const selectVerifiedOnline = () => {
    setSelectedKeys(
      new Set(candidates.filter((c) => c.validation?.valid === true).map((c) => c.rowKey)),
    );
  };

  const handleVerifySelected = async () => {
    const targets = candidates.filter((c) => selectedKeys.has(c.rowKey));
    if (!targets.length) {
      setStatusMessage({ type: 'error', text: 'Select at least one channel to verify.' });
      return;
    }

    setVerifying(true);
    setVerifyProgress({ done: 0, total: targets.length });
    setStatusMessage(null);

    let done = 0;
    let onlineCount = 0;
    const concurrency = 3;

    const runOne = async (row: CandidateRow) => {
      setCandidates((prev) =>
        prev.map((c) => (c.rowKey === row.rowKey ? { ...c, checking: true } : c)),
      );
      try {
        const result = row.streamUrl
          ? await validateStreamViaServer({
              url: row.streamUrl,
              protocol: (row.protocol === 'NONE' ? 'HLS' : row.protocol) as StreamProtocol,
              userAgent: row.userAgent || undefined,
              referer: row.referer || undefined,
            })
          : {
              valid: false,
              status: 'no_stream' as const,
              detectedProtocol: 'UNKNOWN' as const,
              httpStatus: null,
              contentType: '',
              latencyMs: 0,
              isLiveHint: false,
              drmDetected: false,
              qualityVariants: [],
              finalUrl: '',
              message: 'No stream URL attached — Website Only entry.',
              checkedAt: new Date().toISOString(),
            };

        if (result.valid) onlineCount += 1;
        setCandidates((prev) =>
          prev.map((c) =>
            c.rowKey === row.rowKey ? { ...c, checking: false, validation: result } : c,
          ),
        );
      } catch (err) {
        setCandidates((prev) =>
          prev.map((c) =>
            c.rowKey === row.rowKey
              ? {
                  ...c,
                  checking: false,
                  validation: {
                    valid: false,
                    status: 'error',
                    detectedProtocol: 'UNKNOWN',
                    httpStatus: null,
                    contentType: '',
                    latencyMs: 0,
                    isLiveHint: false,
                    drmDetected: false,
                    qualityVariants: [],
                    finalUrl: row.streamUrl,
                    message: err instanceof Error ? err.message : 'Validation request failed.',
                    checkedAt: new Date().toISOString(),
                  },
                }
              : c,
          ),
        );
      } finally {
        done += 1;
        setVerifyProgress({ done, total: targets.length });
      }
    };

    const queue = [...targets];
    const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      while (queue.length > 0) {
        const item = queue.shift();
        if (item) await runOne(item);
      }
    });
    await Promise.all(workers);

    setVerifying(false);
    setStatusMessage({
      type: 'ok',
      text: `Verification finished: ${onlineCount} of ${targets.length} selected entries returned reachable playable streams.`,
    });
  };

  const handlePublishSelected = async () => {
    const targets = candidates.filter((c) => selectedKeys.has(c.rowKey));
    if (!targets.length) {
      setStatusMessage({ type: 'error', text: 'Select at least one channel to publish.' });
      return;
    }

    setPublishing(true);
    setStatusMessage(null);
    let created = 0;
    let updated = 0;
    let skipped = 0;

    try {
      // Deduplicate selected rows by channel ID (prefer valid/online entry)
      const uniqueTargets = new Map<string, CandidateRow>();
      for (const t of targets) {
        const prev = uniqueTargets.get(t.id);
        if (!prev || (!prev.validation?.valid && t.validation?.valid)) {
          uniqueTargets.set(t.id, t);
        }
      }

      const items = Array.from(uniqueTargets.values());
      const ops: Array<{
        type: 'set_channel' | 'update_channel' | 'set_server' | 'update_server';
        id: string;
        data: Record<string, unknown>;
      }> = [];

      for (const row of items) {
        const chRef = doc(db, 'channels', row.id);
        const existingSnap = await getDoc(chRef);
        const exists = existingSnap.exists();

        if (exists && !updateExisting) {
          skipped += 1;
          continue;
        }

        // Strict honesty: ONLY mark online if server validator confirmed valid: true
        const val = row.validation;
        let status: ChannelStatus = 'no_stream';
        if (row.streamUrl) {
          if (val?.valid) status = 'online';
          else if (val?.status === 'drm_protected') status = 'drm_protected';
          else if (val?.status === 'offline' || val?.status === 'expired') status = 'offline';
          else if (val?.status === 'error') status = 'error';
          else status = 'offline'; // Never claim unverified stream is online
        }

        const detectedProto: StreamProtocol =
          val?.detectedProtocol === 'MP4' || val?.detectedProtocol === 'DASH' || val?.detectedProtocol === 'HLS'
            ? val.detectedProtocol
            : row.protocol === 'NONE'
              ? 'HLS'
              : row.protocol;

        const streamFormat: ChannelStreamFormat = row.streamUrl ? detectedProto : 'NONE';
        const isPlayableActive = Boolean(row.streamUrl && val?.valid);

        const verifiedBackupList = (row.backupStreams || []).filter((b) => b.valid && b.url);
        const activeServerCount =
          verifiedBackupList.length > 0
            ? Math.min(5, verifiedBackupList.length)
            : isPlayableActive
              ? 1
              : 0;

        const commonChannelFields = {
          name: row.name.slice(0, 120),
          logoUrl: sanitizeSafeUrl(row.logoUrl, 512),
          countryId: slugifyId(row.countryId, 64),
          countryName: row.countryName.slice(0, 80),
          language: (row.language || 'International').slice(0, 60),
          categoryId: slugifyId(row.categoryId, 64),
          categoryName: row.categoryName.slice(0, 80),
          broadcaster: (row.broadcaster || row.name).slice(0, 120),
          description: row.officialWebsiteUrl
            ? `Imported ${row.countryName} ${row.categoryName.toLowerCase()} broadcaster entry. Visit the official site for licensing and official broadcasts.`
            : `Imported ${row.countryName} ${row.categoryName.toLowerCase()} broadcaster entry.`,
          officialWebsiteUrl: sanitizeSafeUrl(row.officialWebsiteUrl, 512),
          streamFormat,
          status,
          isActive: true,
          isFeatured: false,
          sortOrder: 100,
          activeServerCount,
          ...(val?.checkedAt ? { lastCheckedAt: val.checkedAt.slice(0, 64) } : {}),
          ...(val?.message ? { lastError: val.valid ? '' : val.message.slice(0, 300) } : {}),
        };

        if (exists) {
          ops.push({ type: 'update_channel', id: row.id, data: commonChannelFields });
          updated += 1;
        } else {
          ops.push({
            type: 'set_channel',
            id: row.id,
            data: { id: row.id, ...commonChannelFields },
          });
          created += 1;
        }

        // Write up to 5 server slots using ${channelId}_s${slot} ID format (matches AdminChannels.tsx)
        const serverEntries: BackupServerEntry[] =
          verifiedBackupList.length > 0
            ? verifiedBackupList.slice(0, 5)
            : row.streamUrl
              ? [
                  {
                    slot: 1,
                    serverName: 'Server 1',
                    url: sanitizeSafeUrl(row.streamUrl, 1024),
                    protocol: detectedProto,
                    quality: (row.quality || 'Auto').slice(0, 32),
                    userAgent: (row.userAgent || '').slice(0, 256),
                    referer: sanitizeSafeUrl(row.referer, 512),
                    valid: Boolean(val?.valid),
                    status: (val ? val.status : 'unchecked') as ServerStatus,
                    httpStatus: val?.httpStatus,
                    latencyMs: val?.latencyMs,
                    message: val?.message || '',
                    checkedAt: val?.checkedAt,
                  },
                ]
              : [];

        for (let sIdx = 0; sIdx < serverEntries.length; sIdx += 1) {
          const entry = serverEntries[sIdx];
          const slot = sIdx + 1;
          const srvId = `${row.id}_s${slot}`.slice(0, 100);
          const srvRef = doc(db, 'stream_servers', srvId);
          const srvSnap = await getDoc(srvRef);

          const srvCommon = {
            serverSlot: slot,
            serverName: entry.serverName || `Server ${slot}`,
            streamUrl: sanitizeSafeUrl(entry.url, 1024),
            protocol: entry.protocol || detectedProto,
            quality: (entry.quality || 'Auto').slice(0, 32),
            priority: slot,
            isActive: Boolean(entry.valid && entry.url),
            userAgent: (entry.userAgent || '').slice(0, 256),
            referer: sanitizeSafeUrl(entry.referer, 512),
            lastStatus: entry.status,
            ...(typeof entry.httpStatus === 'number' ? { lastHttpCode: entry.httpStatus } : {}),
            ...(typeof entry.latencyMs === 'number' ? { lastLatencyMs: entry.latencyMs } : {}),
            ...(entry.message ? { lastError: entry.valid ? '' : entry.message.slice(0, 400) } : {}),
            ...(entry.checkedAt ? { lastCheckedAt: entry.checkedAt.slice(0, 64) } : {}),
          };

          if (srvSnap.exists()) {
            ops.push({ type: 'update_server', id: srvId, data: srvCommon });
          } else {
            ops.push({
              type: 'set_server',
              id: srvId,
              data: { id: srvId, channelId: row.id, ...srvCommon },
            });
          }
        }
      }

      // Commit in safe chunks of 180 operations
      for (let i = 0; i < ops.length; i += 180) {
        const chunk = ops.slice(i, i + 180);
        const batch = writeBatch(db);
        for (const op of chunk) {
          if (op.type === 'set_channel') {
            batch.set(doc(db, 'channels', op.id), {
              ...op.data,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else if (op.type === 'update_channel') {
            batch.update(doc(db, 'channels', op.id), {
              ...op.data,
              updatedAt: serverTimestamp(),
            });
          } else if (op.type === 'set_server') {
            batch.set(doc(db, 'stream_servers', op.id), {
              ...op.data,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.update(doc(db, 'stream_servers', op.id), {
              ...op.data,
              updatedAt: serverTimestamp(),
            });
          }
        }
        await batch.commit();
      }

      setStatusMessage({
        type: 'ok',
        text: `Published to Firestore: ${created} created, ${updated} updated, ${skipped} skipped (already existed). Only streams verified reachable were activated as Online.`,
      });
    } catch (error) {
      setStatusMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Publishing to Firestore failed.',
      });
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white flex items-center gap-2.5">
            <DownloadCloud className="w-6 h-6 text-cyan-400" />
            Import &amp; Discover Channels
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Preview global broadcaster metadata from IPTV-org
            {totalGlobalCatalogCount > 0 ? ` (${totalGlobalCatalogCount.toLocaleString()} channels` : ''}
            {totalStreamsIndexed > 0 ? `, ${totalStreamsIndexed.toLocaleString()} stream links)` : totalGlobalCatalogCount > 0 ? ')' : ''} or parse custom authorized M3U playlists.
          </p>
        </div>

        <button
          onClick={() => void handleRefreshCatalog()}
          disabled={discoveryLoading}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0d1730] border border-[#1a2b52] hover:border-cyan-500/40 text-slate-200 text-xs font-semibold disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${discoveryLoading ? 'animate-spin text-cyan-400' : 'text-cyan-400'}`} />
          Refresh Channel Catalog
        </button>
      </div>

      {/* Authorization & Safety Disclaimer */}
      <div className="flex items-start gap-3 p-4 rounded-xl bg-amber-500/10 border border-amber-500/25 text-amber-200 text-xs leading-relaxed">
        <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
        <div>
          <strong className="text-amber-300 font-semibold">Discovery &amp; Rights Notice:</strong>{' '}
          Public directories and IPTV-org playlists are discovery sources only — they are not proof of broadcast authorization or guaranteed uptime. Unverified stream URLs are never activated automatically. Always verify live reachability and confirm broadcast rights before activating any stream server.
        </div>
      </div>

      {/* Mode Switcher */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'discover' as const, label: 'IPTV-org Catalog Discovery', icon: Globe },
          { id: 'playlist' as const, label: 'Country M3U Playlist', icon: Radio },
          { id: 'custom_m3u' as const, label: 'Custom M3U Import', icon: FileText },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => {
              setMode(tab.id);
              setStatusMessage(null);
            }}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
              mode === tab.id
                ? 'bg-cyan-500 text-[#040711] border-cyan-400'
                : 'bg-[#081022] text-slate-300 border-[#172546] hover:border-cyan-500/40'
            }`}
          >
            <tab.icon className="w-3.5 h-3.5" />
            {tab.label}
          </button>
        ))}
      </div>

      {/* Controls Card */}
      <div className="bg-[#081022] border border-[#162344] rounded-2xl p-5 space-y-4">
        {mode === 'discover' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="space-y-1 text-xs">
              <span className="text-slate-400">Country</span>
              <select
                value={countryCode}
                onChange={(e) => setCountryCode(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#0d1730] border border-[#1a2b52] text-slate-100 text-xs focus:outline-none focus:border-cyan-400"
              >
                <option value="ALL">All Countries</option>
                {countryOptions.map((c) => (
                  <option key={c.code} value={c.code}>
                    {countryCodeToFlag(c.code)} {c.name} ({c.code})
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-slate-400">Category</span>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#0d1730] border border-[#1a2b52] text-slate-100 text-xs focus:outline-none focus:border-cyan-400"
              >
                <option value="">All Categories</option>
                <option value="news">News</option>
                <option value="sports">Sports</option>
                <option value="entertainment">Entertainment</option>
                <option value="movies">Movies</option>
                <option value="music">Music</option>
                <option value="kids">Kids</option>
                <option value="religious">Religious</option>
                <option value="documentary">Documentary</option>
                <option value="education">Education</option>
                <option value="business">Business</option>
                <option value="general">General</option>
              </select>
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-slate-400">Search Name</span>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="e.g. Somoy, BBC, News"
                  className="w-full pl-8 pr-3 py-2 rounded-lg bg-[#0d1730] border border-[#1a2b52] text-slate-100 text-xs focus:outline-none focus:border-cyan-400"
                />
              </div>
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-slate-400">Preview Limit</span>
              <select
                value={limitCount}
                onChange={(e) => setLimitCount(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg bg-[#0d1730] border border-[#1a2b52] text-slate-100 text-xs focus:outline-none focus:border-cyan-400"
              >
                <option value={25}>25 channels</option>
                <option value={60}>60 channels</option>
                <option value={120}>120 channels</option>
                <option value={200}>200 channels</option>
              </select>
            </label>
          </div>
        )}

        {mode === 'playlist' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 text-xs">
              <span className="text-slate-400">Public Playlist Region</span>
              <select
                value={countryCode}
                onChange={(e) => setCountryCode(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#0d1730] border border-[#1a2b52] text-slate-100 text-xs focus:outline-none focus:border-cyan-400"
              >
                <option value="ALL">Global Index Playlist (index.m3u)</option>
                {countryOptions.map((c) => (
                  <option key={c.code} value={c.code}>
                    {countryCodeToFlag(c.code)} {c.name} ({c.code.toLowerCase()}.m3u)
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-slate-400">Entry Limit</span>
              <select
                value={limitCount}
                onChange={(e) => setLimitCount(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg bg-[#0d1730] border border-[#1a2b52] text-slate-100 text-xs focus:outline-none focus:border-cyan-400"
              >
                <option value={30}>30 entries</option>
                <option value={60}>60 entries</option>
                <option value={120}>120 entries</option>
                <option value={250}>250 entries</option>
              </select>
            </label>
          </div>
        )}

        {mode === 'custom_m3u' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="sm:col-span-2 space-y-1 text-xs">
                <span className="text-slate-400">Authorized M3U Playlist URL (optional if pasting below)</span>
                <input
                  type="url"
                  value={m3uUrl}
                  onChange={(e) => setM3uUrl(e.target.value)}
                  placeholder="https://example.com/authorized-channels.m3u8"
                  className="w-full px-3 py-2 rounded-lg bg-[#0d1730] border border-[#1a2b52] text-slate-100 text-xs focus:outline-none focus:border-cyan-400"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-slate-400">Assign Country</span>
                <select
                  value={m3uCountryId}
                  onChange={(e) => setM3uCountryId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0d1730] border border-[#1a2b52] text-slate-100 text-xs focus:outline-none focus:border-cyan-400"
                >
                  {GLOBAL_COUNTRIES.map((c) => (
                    <option key={c.id} value={c.id}>
                      {countryCodeToFlag(c.code)} {c.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="block space-y-1 text-xs">
              <span className="text-slate-400">Or Paste Raw M3U Content</span>
              <textarea
                rows={4}
                value={m3uText}
                onChange={(e) => setM3uText(e.target.value)}
                placeholder={'#EXTM3U\n#EXTINF:-1 tvg-logo="https://..." group-title="News",Channel Name\nhttps://stream.example.com/live.m3u8'}
                className="w-full px-3 py-2 rounded-lg bg-[#0d1730] border border-[#1a2b52] text-slate-100 text-xs font-mono focus:outline-none focus:border-cyan-400"
              />
            </label>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#14203d]">
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
            {mode === 'discover' && (
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includePlaylist}
                  onChange={(e) => setIncludePlaylist(e.target.checked)}
                  className="accent-cyan-500"
                />
                <span>Match public playlist URLs (unverified)</span>
              </label>
            )}
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={hideDuplicates}
                onChange={(e) => setHideDuplicates(e.target.checked)}
                className="accent-cyan-500"
              />
              <span>Hide existing Firestore duplicates</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={updateExisting}
                onChange={(e) => setUpdateExisting(e.target.checked)}
                className="accent-cyan-500"
              />
              <span>Update existing records</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {mode === 'discover' && (
              <button
                onClick={() => void handleDiscoverAndVerify()}
                disabled={loadingFetch}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-500/20 border border-emerald-500/40 hover:bg-emerald-500/30 disabled:opacity-60 text-emerald-200 font-semibold text-xs cursor-pointer"
              >
                {loadingFetch ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                Discover &amp; Auto-Verify (up to 20)
              </button>
            )}
            <button
              onClick={() =>
                void (mode === 'discover'
                  ? handleDiscover()
                  : mode === 'playlist'
                    ? handleLoadPlaylist()
                    : handleParseCustomM3U())
              }
              disabled={loadingFetch}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-[#040711] font-semibold text-xs cursor-pointer"
            >
              {loadingFetch ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              {mode === 'custom_m3u' ? 'Parse Playlist' : 'Fetch Preview'}
            </button>
          </div>
        </div>
      </div>

      {/* Status Alert */}
      {statusMessage && (
        <div
          className={`flex items-start gap-2.5 p-3.5 rounded-xl border text-xs ${
            statusMessage.type === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
              : statusMessage.type === 'error'
                ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                : 'bg-cyan-500/10 border-cyan-500/30 text-cyan-200'
          }`}
        >
          {statusMessage.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
          ) : statusMessage.type === 'error' ? (
            <XCircle className="w-4 h-4 shrink-0 text-rose-400" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 text-cyan-400" />
          )}
          <span>{statusMessage.text}</span>
        </div>
      )}

      {/* Bulk Action Bar */}
      {candidates.length > 0 && (
        <div className="bg-[#081022] border border-[#162344] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-300 font-medium tabular-nums">
              {selectedKeys.size} selected / {visibleCandidates.length} shown
            </span>
            <button
              onClick={selectAllVisible}
              className="px-2.5 py-1 rounded-md bg-[#0d1730] border border-[#1a2b52] text-slate-200 hover:border-cyan-500/40 cursor-pointer"
            >
              Select All
            </button>
            <button
              onClick={selectVerifiedOnline}
              className="px-2.5 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20 cursor-pointer"
            >
              Select Verified Online
            </button>
            <button
              onClick={clearSelection}
              className="px-2.5 py-1 rounded-md bg-[#0d1730] border border-[#1a2b52] text-slate-400 hover:text-white cursor-pointer"
            >
              Clear
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => void handleVerifySelected()}
              disabled={verifying || selectedKeys.size === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0d1730] border border-cyan-500/35 text-cyan-200 hover:bg-[#13254a] disabled:opacity-50 text-xs font-semibold cursor-pointer"
            >
              {verifying ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Checking {verifyProgress?.done}/{verifyProgress?.total}...
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" />
                  Verify Selected
                </>
              )}
            </button>

            <button
              onClick={() => void handlePublishSelected()}
              disabled={publishing || selectedKeys.size === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-[#040711] text-xs font-semibold cursor-pointer"
            >
              {publishing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Publishing...
                </>
              ) : (
                <>
                  <Upload className="w-3.5 h-3.5" />
                  Publish Selected
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Preview Table */}
      {visibleCandidates.length > 0 && (
        <div className="bg-[#081022] border border-[#162344] rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0b152c] border-b border-[#162344] text-slate-400">
                <tr>
                  <th className="py-3 px-3 w-10"></th>
                  <th className="py-3 px-3">Channel</th>
                  <th className="py-3 px-3">Country / Category</th>
                  <th className="py-3 px-3">Source / Stream</th>
                  <th className="py-3 px-3">Validation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#121f3d]">
                {visibleCandidates.map((row) => {
                  const dup = isDuplicate(row);
                  const selected = selectedKeys.has(row.rowKey);
                  const officialHref = sanitizeUrlForHref(row.officialWebsiteUrl);
                  return (
                    <tr
                      key={row.rowKey}
                      onClick={() => toggleSelect(row.rowKey)}
                      className={`hover:bg-[#0d1730]/70 transition-colors cursor-pointer ${
                        selected ? 'bg-cyan-500/5' : ''
                      }`}
                    >
                      <td className="py-2.5 px-3">
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={() => {}}
                          className="accent-cyan-500 cursor-pointer"
                        />
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2.5 min-w-[200px]">
                          <ChannelLogo name={row.name} logoUrl={row.logoUrl} size="sm" />
                          <div className="min-w-0">
                            <p className="font-semibold text-white truncate max-w-[220px]">{row.name}</p>
                            <div className="flex items-center gap-2 mt-0.5 text-[11px] text-slate-400">
                              <span className="font-mono truncate max-w-[140px]">{row.id}</span>
                              {dup && (
                                <span className="text-amber-300 font-medium">Exists in DB</span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <p className="text-slate-200">
                          {countryCodeToFlag(row.countryCode)} {row.countryName}
                        </p>
                        <p className="text-[11px] text-slate-400">{row.categoryName}</p>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="space-y-0.5">
                          {row.streamUrl ? (
                            <p className="text-cyan-300 font-mono text-[11px] truncate max-w-[220px]">
                              {row.protocol} · {row.streamUrl}
                            </p>
                          ) : (
                            <p className="text-slate-400 text-[11px]">Website Only (no stream URL)</p>
                          )}
                          {officialHref && (
                            <a
                              href={officialHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-1 text-[11px] text-slate-300 hover:text-cyan-300"
                            >
                              Official site <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 min-w-[170px]">
                        {row.checking ? (
                          <span className="inline-flex items-center gap-1.5 text-cyan-300">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            Checking...
                          </span>
                        ) : row.validation ? (
                          <div className="space-y-0.5">
                            <span
                              className={`font-semibold ${
                                row.validation.valid
                                  ? 'text-emerald-400'
                                  : row.validation.status === 'drm_protected'
                                    ? 'text-amber-300'
                                    : 'text-rose-400'
                              }`}
                            >
                              {formatStatusLabel(row.validation.status)}
                              {row.validation.httpStatus ? ` (${row.validation.httpStatus})` : ''}
                              {row.validation.latencyMs ? ` · ${row.validation.latencyMs}ms` : ''}
                            </span>
                            <p className="text-[11px] text-slate-400 truncate max-w-[200px]">
                              {row.validation.message}
                            </p>
                          </div>
                        ) : (
                          <span className="text-slate-500">Not checked yet</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {!loadingFetch && candidates.length === 0 && (
        <div className="bg-[#081022] border border-[#162344] rounded-2xl p-10 text-center space-y-2">
          <DownloadCloud className="w-8 h-8 text-slate-500 mx-auto" />
          <p className="text-sm font-medium text-slate-200">No import preview loaded</p>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Choose a country, category, or paste an authorized M3U playlist above, then click Fetch Preview to review channels before verification and publishing.
          </p>
        </div>
      )}
    </div>
  );
};
