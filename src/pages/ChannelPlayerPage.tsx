import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  Flag,
  Heart,
  Loader2,
  Radio,
  Search,
  Server,
  Shield,
  Star,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCatalog } from '../context/CatalogContext';
import { formatStatusLabel, sanitizeUrlForHref, validateStreamViaServer } from '../lib/validators';
import { COUNTRY_CODE_BY_ID, countryCodeToFlag } from '../lib/countryFlags';
import { formatReturnLabel, getLastListUrl } from '../lib/navigationState';
import { VideoPlayer } from '../components/VideoPlayer';
import { ChannelLogo } from '../components/ChannelLogo';
import { PlayZCircleTile, PlayZMarqueeStrip, PlayZServerRow, type PlayZServerButton } from '../components/PlayZPlayerChrome';
import { ReportModal } from '../components/ReportModal';
import { AIPlaybackDoctor, type PlaybackIssue } from '../components/AIPlaybackDoctor';
import {
  SPORT_CATEGORY_BY_ID,
  classifyChannelSports,
  getSportServerHeading,
  getSportServerLabel,
  isSportsChannel,
} from '../lib/sportCategories';
import type { Channel, StreamServer, StreamValidationResponse } from '../types/tv';

interface ResolvedServerResponse {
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
  referer?: string;
}

type QuickFilter = 'same' | 'all' | 'playable' | 'bangladesh' | 'india' | 'sports' | 'kids' | 'discovery';

type CachedResolvedEntry = {
  expiresAt: number;
  servers: ResolvedServerResponse[];
  officialWebsiteUrl: string;
  message: string;
};

const CLIENT_RESOLVED_CACHE = new Map<string, CachedResolvedEntry>();
const CLIENT_RESOLVED_CACHE_MAX = 60;
const RESOLVED_STORAGE_KEY = 'ssm_tv_resolved_cache_v1';

function setClientResolvedCache(key: string, entry: CachedResolvedEntry) {
  const now = Date.now();
  if (CLIENT_RESOLVED_CACHE.size >= CLIENT_RESOLVED_CACHE_MAX) {
    for (const [k, v] of CLIENT_RESOLVED_CACHE) {
      if (v.expiresAt <= now) CLIENT_RESOLVED_CACHE.delete(k);
    }
    while (CLIENT_RESOLVED_CACHE.size >= CLIENT_RESOLVED_CACHE_MAX) {
      const oldestKey = CLIENT_RESOLVED_CACHE.keys().next().value;
      if (oldestKey === undefined) break;
      CLIENT_RESOLVED_CACHE.delete(oldestKey);
    }
  }
  CLIENT_RESOLVED_CACHE.set(key, entry);
}

function readPersistedResolved(key: string): CachedResolvedEntry | null {
  const mem = CLIENT_RESOLVED_CACHE.get(key);
  if (mem && mem.expiresAt > Date.now()) return mem;
  try {
    const raw = localStorage.getItem(RESOLVED_STORAGE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, CachedResolvedEntry>;
    const hit = map[key];
    if (hit && hit.expiresAt > Date.now() && hit.servers?.length > 0) {
      setClientResolvedCache(key, hit);
      return hit;
    }
  } catch {
    // ignore storage parse error
  }
  return null;
}

function writePersistedResolved(key: string, entry: CachedResolvedEntry) {
  setClientResolvedCache(key, entry);
  if (!entry.servers.length) return;
  try {
    const raw = localStorage.getItem(RESOLVED_STORAGE_KEY);
    const map = (raw ? JSON.parse(raw) : {}) as Record<string, CachedResolvedEntry>;
    const now = Date.now();
    // Prune expired entries & keep cache compact
    const pruned: Record<string, CachedResolvedEntry> = {};
    let kept = 0;
    for (const [k, v] of Object.entries(map)) {
      if (v && v.expiresAt > now && kept < 40) {
        pruned[k] = v;
        kept += 1;
      }
    }
    pruned[key] = entry;
    localStorage.setItem(RESOLVED_STORAGE_KEY, JSON.stringify(pruned));
  } catch {
    // ignore quota error
  }
}

interface ResolveApiPayload {
  playable?: boolean;
  servers?: ResolvedServerResponse[];
  officialWebsiteUrl?: string;
  message?: string;
}

const INFLIGHT_RESOLVE_MAP = new Map<string, Promise<ResolveApiPayload>>();

function fetchResolvePlayableDedup(name: string, countryCode: string, fresh = false): Promise<ResolveApiPayload> {
  const key = `${name.toLowerCase().trim()}|${countryCode.toUpperCase()}`;
  if (!fresh) {
    const existing = INFLIGHT_RESOLVE_MAP.get(key);
    if (existing) return existing;
  }
  const params = new URLSearchParams({ name, country: countryCode });
  if (fresh) params.set('fresh', '1');
  const task = fetch(`/api/catalog/resolve-playable?${params.toString()}`)
    .then(async (res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as ResolveApiPayload;
    })
    .finally(() => {
      if (!fresh) INFLIGHT_RESOLVE_MAP.delete(key);
    });
  if (!fresh) INFLIGHT_RESOLVE_MAP.set(key, task);
  return task;
}

interface HealthSnapshotItem {
  valid: boolean;
  status: string;
  latencyMs: number;
  corsAllowed: boolean;
  httpStatus: number | null;
  checkedAt: string;
}

let cachedHealthSnapshot: { expiresAt: number; urls: Record<string, HealthSnapshotItem> } | null = null;
let inFlightHealthSnapshot: Promise<Record<string, HealthSnapshotItem>> | null = null;

function fetchHealthSnapshotCached(): Promise<Record<string, HealthSnapshotItem>> {
  if (cachedHealthSnapshot && cachedHealthSnapshot.expiresAt > Date.now()) {
    return Promise.resolve(cachedHealthSnapshot.urls);
  }
  if (inFlightHealthSnapshot) return inFlightHealthSnapshot;
  inFlightHealthSnapshot = fetch('/api/catalog/health-snapshot')
    .then((r) => (r.ok ? r.json() : { urls: {} }))
    .then((data: { urls?: Record<string, HealthSnapshotItem> }) => {
      const urls = data.urls || {};
      cachedHealthSnapshot = { expiresAt: Date.now() + 2 * 60_000, urls };
      return urls;
    })
    .catch(() => cachedHealthSnapshot?.urls || {})
    .finally(() => {
      inFlightHealthSnapshot = null;
    });
  return inFlightHealthSnapshot;
}

export const ChannelPlayerPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const returnUrl = ((location.state as { from?: string } | null)?.from) || getLastListUrl() || '/';
  const backLabel = formatReturnLabel(returnUrl);
  const handleBack = () => {
    navigate(returnUrl);
  };
  const { user, isAdmin } = useAuth();
  const {
    channels,
    sportsChannels,
    findChannelById,
    serversByChannel,
    favoriteIds,
    appSettings,
    loading: catalogLoading,
    toggleFavorite,
    recordWatchHistory,
  } = useCatalog();

  const channelIndex = useMemo(() => channels.findIndex((c) => c.id === id), [channels, id]);
  const channel = useMemo(() => findChannelById(id), [findChannelById, id]);
  const firestoreServers = useMemo(
    () => (channel ? serversByChannel[channel.id] || [] : []),
    [channel, serversByChannel],
  );
  const [healthSnapshot, setHealthSnapshot] = useState<Record<string, HealthSnapshotItem>>(
    () => cachedHealthSnapshot?.urls || {},
  );

  useEffect(() => {
    let active = true;
    void fetchHealthSnapshotCached().then((urls) => {
      if (active) setHealthSnapshot(urls);
    });
    return () => {
      active = false;
    };
  }, [id]);

  const activeFirestoreServers = useMemo(
    () =>
      firestoreServers
        .filter((s) => s.isActive && s.streamUrl.trim().length > 0)
        .map((s) => {
          const snap = healthSnapshot[s.streamUrl.trim()];
          if (!snap) return s;
          // Apply fresher server-monitor health verdict in memory so viewers skip dead links immediately
          const prevMs = s.lastCheckedAt ? Date.parse(s.lastCheckedAt) : 0;
          const snapMs = snap.checkedAt ? Date.parse(snap.checkedAt) : 0;
          if (Number.isFinite(snapMs) && snapMs >= prevMs) {
            return {
              ...s,
              lastStatus: (snap.valid
                ? 'online'
                : snap.status === 'drm_protected'
                  ? 'drm_protected'
                  : snap.status === 'expired'
                    ? 'expired'
                    : 'offline') as StreamServer['lastStatus'],
              lastLatencyMs: snap.latencyMs > 0 ? snap.latencyMs : s.lastLatencyMs,
              corsAllowed: snap.corsAllowed,
              ...(typeof snap.httpStatus === 'number' ? { lastHttpCode: snap.httpStatus } : {}),
              lastCheckedAt: snap.checkedAt,
            };
          }
          return s;
        }),
    [firestoreServers, healthSnapshot],
  );

  const [autoServers, setAutoServers] = useState<StreamServer[]>([]);
  const [aiOverrideServers, setAiOverrideServers] = useState<StreamServer[]>([]);
  const [playbackIssue, setPlaybackIssue] = useState<PlaybackIssue | null>(null);
  const [autoResolving, setAutoResolving] = useState(false);
  const [autoResolveMessage, setAutoResolveMessage] = useState<string | null>(null);
  const [autoOfficialSite, setAutoOfficialSite] = useState<string>('');
  const [selectedServerId, setSelectedServerId] = useState<string | null>(null);
  const [showReportModal, setShowReportModal] = useState(false);
  const [checkingServerId, setCheckingServerId] = useState<string | null>(null);
  const [checkResults, setCheckResults] = useState<Record<string, StreamValidationResponse>>({});
  const [publicLookupLoading, setPublicLookupLoading] = useState(false);
  const [fallbackLookupTried, setFallbackLookupTried] = useState(false);
  const [publicLookupResult, setPublicLookupResult] = useState<{
    message: string;
    officialWebsiteUrl?: string;
    count: number;
  } | null>(null);

  // Instant Switcher Grid State (defaults to 'same' category/country just like PlayZ TV!)
  const [mobilePanel, setMobilePanel] = useState<'channels' | 'info'>('channels');
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('same');
  const [switcherQuery, setSwitcherQuery] = useState('');
  const [gridLimit, setGridLimit] = useState(64);
  const [reloadSignal, setReloadSignal] = useState(0);

  // Reset per-channel state
  useEffect(() => {
    setSelectedServerId(null);
    setCheckResults({});
    setPublicLookupResult(null);
    setAutoServers([]);
    setAiOverrideServers([]);
    setPlaybackIssue(null);
    setAutoResolveMessage(null);
    setAutoOfficialSite('');
    setFallbackLookupTried(false);
    setQuickFilter('same');
  }, [id]);

  useEffect(() => {
    setGridLimit(64);
  }, [quickFilter, switcherQuery]);

  // Automatically resolve & verify real public streams when a channel has no active Firestore server yet
  useEffect(() => {
    if (!channel || activeFirestoreServers.length > 0) {
      setAutoResolving(false);
      return;
    }

    let cancelled = false;
    const code = channel.countryCode || COUNTRY_CODE_BY_ID[channel.countryId] || '';
    const cacheKey = `${channel.name.toLowerCase().trim()}|${code.toUpperCase()}`;

    const cached = readPersistedResolved(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      if (cached.officialWebsiteUrl) setAutoOfficialSite(cached.officialWebsiteUrl);
      if (cached.servers.length > 0) {
        const mapped: StreamServer[] = cached.servers.map((s) => ({ ...s, channelId: channel.id }));
        setAutoServers(mapped);
        setSelectedServerId(mapped[0].id);
      } else {
        setAutoServers([]);
      }
      setAutoResolveMessage(cached.message);
      setAutoResolving(false);
      return;
    }

    setAutoServers([]);
    setSelectedServerId(null);
    setAutoResolving(true);
    setAutoResolveMessage(null);

    fetchResolvePlayableDedup(channel.name, code, false)
      .then((data) => {
        if (cancelled) return;
        const serversList = data.playable && Array.isArray(data.servers) ? data.servers : [];
        const msg =
          data.message ||
          (serversList.length
            ? `Verified ${serversList.length} live server(s) ready to play.`
            : 'No verified public direct stream available — open the official broadcaster website.');

        writePersistedResolved(cacheKey, {
          expiresAt: Date.now() + (serversList.length ? 30 : 3) * 60_000,
          servers: serversList,
          officialWebsiteUrl: data.officialWebsiteUrl || '',
          message: msg,
        });

        if (data.officialWebsiteUrl) {
          setAutoOfficialSite(data.officialWebsiteUrl);
        }
        if (serversList.length > 0) {
          const mapped: StreamServer[] = serversList.map((s) => ({
            ...s,
            channelId: channel.id,
          }));
          setAutoServers(mapped);
          setSelectedServerId(mapped[0].id);
          setAutoResolveMessage(msg);
        } else {
          setAutoServers([]);
          setAutoResolveMessage(msg);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setAutoResolveMessage(
          typeof navigator !== 'undefined' && navigator.onLine === false
            ? 'No internet connection. Please check your network and retry.'
            : 'Unable to verify live stream sources right now.',
        );
      })
      .finally(() => {
        if (!cancelled) setAutoResolving(false);
      });

    return () => {
      cancelled = true;
    };
  }, [channel?.id, channel?.name, channel?.countryId, activeFirestoreServers.length]);

  // Background non-blocking health check for configured Firestore servers that have not been verified recently
  useEffect(() => {
    if (!channel || activeFirestoreServers.length === 0) return;
    const stale = activeFirestoreServers.filter((s) => !s.lastStatus || s.lastStatus === 'unchecked');
    if (stale.length === 0) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      fetch('/api/health/check-streams', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: stale.slice(0, 6).map((s) => ({
            id: s.id,
            url: s.streamUrl,
            protocol: s.protocol,
            referer: s.referer || '',
          })),
        }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { results?: Array<StreamValidationResponse & { id: string }> } | null) => {
          if (cancelled || !data?.results?.length) return;
          setCheckResults((prev) => {
            const next = { ...prev };
            for (const item of data.results || []) {
              if (item.id && !next[item.id]) next[item.id] = item;
            }
            return next;
          });
        })
        .catch(() => {});
    }, 800);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [channel?.id, activeFirestoreServers.length]);

  const channelServers =
    aiOverrideServers.length > 0
      ? aiOverrideServers
      : activeFirestoreServers.length > 0
        ? activeFirestoreServers
        : autoServers;

  useEffect(() => {
    if (!channelServers.length) {
      setSelectedServerId(null);
      return;
    }
    const playable = channelServers.filter((s) => s.isActive && s.streamUrl.trim().length > 0);
    if (playable.length && !playable.some((s) => s.id === selectedServerId)) {
      setSelectedServerId(playable[0].id);
    }
  }, [channelServers, selectedServerId]);

  const switcherPool = useMemo(() => {
    const map = new Map<string, Channel>();
    for (const c of channels) {
      if (c.isActive) map.set(c.id, c);
    }
    for (const c of sportsChannels) {
      if (c.isActive && !map.has(c.id)) map.set(c.id, c);
    }
    const all = Array.from(map.values());
    const q = switcherQuery.trim().toLowerCase();

    const filtered = all.filter((c) => {
      if (quickFilter === 'same' && channel) {
        const curCat = (channel.categoryId || '').toLowerCase();
        const curCountry = (channel.countryId || '').toLowerCase();
        const curLang = (channel.language || '').toLowerCase();
        const sameCategory = curCat && c.categoryId.toLowerCase() === curCat;
        const sameCountry = curCountry && c.countryId.toLowerCase() === curCountry;
        const sameBangla =
          (curLang.includes('bengali') || curLang.includes('bangla') || curCountry === 'bangladesh') &&
          (c.countryId === 'bangladesh' ||
            c.language.toLowerCase().includes('bengali') ||
            c.language.toLowerCase().includes('bangla'));
        // Sports/Kids/Movies/News/Documentary: match category strictly for focused suggestions
        if (['sports', 'kids', 'movies', 'news', 'documentary', 'music', 'religious'].includes(curCat)) {
          if (!sameCategory) return false;
        } else if (curCountry === 'bangladesh' || sameBangla) {
          // Bangladesh / Bengali TV: suggest all Bangladesh & Bengali channels like PlayZ TV
          if (!sameBangla && !sameCountry) return false;
        } else if (curCountry) {
          if (!sameCountry && !sameCategory) return false;
        } else if (curCat && !sameCategory) {
          return false;
        }
      } else if (quickFilter === 'playable') {
        const hasSrv = (serversByChannel[c.id] || []).some((s) => s.isActive && s.streamUrl.trim());
        if (!hasSrv && c.status !== 'online' && (c.candidateStreamCount || 0) === 0) return false;
      } else if (quickFilter === 'bangladesh') {
        if (c.countryId !== 'bangladesh') return false;
      } else if (quickFilter === 'india') {
        if (c.countryId !== 'india') return false;
      } else if (quickFilter === 'sports') {
        if (c.categoryId !== 'sports') return false;
      } else if (quickFilter === 'kids') {
        const hay = `${c.name} ${c.categoryId} ${c.categoryName}`.toLowerCase();
        if (
          c.categoryId !== 'kids' &&
          !hay.includes('cartoon') &&
          !hay.includes('nick') &&
          !hay.includes('disney') &&
          !hay.includes('baby shark') &&
          !hay.includes('one piece') &&
          !hay.includes('toon')
        ) {
          return false;
        }
      } else if (quickFilter === 'discovery') {
        const hay = `${c.name} ${c.categoryId} ${c.categoryName}`.toLowerCase();
        if (
          c.categoryId !== 'documentary' &&
          !hay.includes('discovery') &&
          !hay.includes('animal') &&
          !hay.includes('nature') &&
          !hay.includes('wildlife') &&
          !hay.includes('national geographic')
        ) {
          return false;
        }
      }

      if (q) {
        return (
          c.name.toLowerCase().includes(q) ||
          c.countryName.toLowerCase().includes(q) ||
          c.categoryName.toLowerCase().includes(q) ||
          c.language.toLowerCase().includes(q)
        );
      }
      return true;
    });

    // Rank playable channels first so tapping in the 4-col grid plays immediately
    return filtered.sort((a, b) => {
      if (channel && a.id === channel.id) return -1;
      if (channel && b.id === channel.id) return 1;
      const score = (ch: Channel) => {
        if ((serversByChannel[ch.id] || []).some((s) => s.isActive && s.streamUrl.trim())) return 100;
        if (ch.status === 'online') return 80;
        if ((ch.candidateStreamCount || 0) > 0) return 40 + Math.min(20, ch.candidateStreamCount || 0);
        return 0;
      };
      return score(b) - score(a) || a.name.localeCompare(b.name);
    });
  }, [channels, sportsChannels, serversByChannel, quickFilter, switcherQuery, channel]);

  if (!channel) {
    if (catalogLoading) {
      return (
        <div className="max-w-3xl mx-auto px-4 py-20 text-center space-y-3">
          <Loader2 className="w-7 h-7 animate-spin text-rose-500 mx-auto" />
          <p className="text-sm text-slate-300">Loading live channel…</p>
        </div>
      );
    }
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="font-display text-2xl font-bold text-white">Channel not found</h1>
        <p className="text-sm text-slate-400">
          This channel may have been removed or the URL is incorrect.
        </p>
        <button
          onClick={handleBack}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-semibold text-sm cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          {backLabel}
        </button>
      </div>
    );
  }

  const prevChannel =
    channelIndex >= 0 && channels.length > 1
      ? channels[(channelIndex - 1 + channels.length) % channels.length]
      : undefined;
  const nextChannel =
    channelIndex >= 0 && channels.length > 1
      ? channels[(channelIndex + 1) % channels.length]
      : undefined;

  const activeServer = channelServers.find((s) => s.id === selectedServerId) || channelServers[0];
  const officialUrl = sanitizeUrlForHref(channel.officialWebsiteUrl || autoOfficialSite);
  const channelSportId = isSportsChannel(channel)
    ? classifyChannelSports({
        ...channel,
        countryCode: channel.countryCode || COUNTRY_CODE_BY_ID[channel.countryId] || '',
      }).primary
    : null;
  const channelSportMeta = channelSportId ? SPORT_CATEGORY_BY_ID[channelSportId] : null;
  const serverPanelHeading = channelSportId ? getSportServerHeading(channelSportId) : 'Stream Servers';
  const sameSportBackupChannels = channelSportId
    ? (() => {
        const seen = new Set<string>([channel.id]);
        const pool: Channel[] = [];
        for (const c of [...channels, ...sportsChannels]) {
          if (!c.isActive || seen.has(c.id)) continue;
          if (!isSportsChannel(c)) continue;
          const hasStream =
            (serversByChannel[c.id] || []).some((s) => s.isActive && s.streamUrl.trim()) ||
            c.status === 'online' ||
            (c.candidateStreamCount || 0) > 0;
          if (!hasStream) continue;
          const cSport = classifyChannelSports({
            ...c,
            countryCode: c.countryCode || COUNTRY_CODE_BY_ID[c.countryId] || '',
          });
          if (cSport.primary === channelSportId || cSport.tags.includes(channelSportId)) {
            seen.add(c.id);
            pool.push(c);
            if (pool.length >= 4) break;
          }
        }
        return pool;
      })()
    : [];
  const isFav = favoriteIds.has(channel.id);

  const handleCheckServer = async (srvId: string, url: string, protocol: 'HLS' | 'MP4' | 'DASH') => {
    setCheckingServerId(srvId);
    try {
      const srv = channelServers.find((s) => s.id === srvId);
      const result = await validateStreamViaServer({
        url,
        protocol,
        userAgent: srv?.userAgent,
        referer: srv?.referer,
        customHeaders: srv?.customHeaders,
      });
      setCheckResults((prev) => ({ ...prev, [srvId]: result }));
    } finally {
      setCheckingServerId(null);
    }
  };

  const handleFavorite = async () => {
    await toggleFavorite(channel);
  };

  const handleCheckPublicSources = async () => {
    setPublicLookupLoading(true);
    try {
      const code = channel.countryCode || COUNTRY_CODE_BY_ID[channel.countryId] || '';
      const params = new URLSearchParams({ name: channel.name, country: code, fresh: '1' });
      const res = await fetch(`/api/catalog/resolve-playable?${params.toString()}`);
      const data = (await res.json()) as {
        playable?: boolean;
        servers?: ResolvedServerResponse[];
        officialWebsiteUrl?: string;
        message?: string;
      };
      if (data.officialWebsiteUrl) setAutoOfficialSite(data.officialWebsiteUrl);
      if (data.playable && Array.isArray(data.servers) && data.servers.length > 0 && activeFirestoreServers.length === 0) {
        const mapped: StreamServer[] = data.servers.map((s) => ({
          ...s,
          channelId: channel.id,
        }));
        setAutoServers(mapped);
        setSelectedServerId(mapped[0].id);
      }
      setPublicLookupResult({
        message: data.message || 'No public direct stream listed — Website Only.',
        officialWebsiteUrl: data.officialWebsiteUrl,
        count: data.servers?.length || 0,
      });
    } catch {
      setPublicLookupResult({
        message: 'Unable to check public sources right now.',
        count: 0,
      });
    } finally {
      setPublicLookupLoading(false);
    }
  };

  const activePlayableServers = channelServers.filter((s) => s.isActive && s.streamUrl.trim());
  const playZServerButtons: PlayZServerButton[] = activePlayableServers.map((srv, idx) => {
    const q = (srv.quality || '').toUpperCase();
    const isBd = (channel.countryId || '').toLowerCase() === 'bangladesh';
    const label =
      idx === 0
        ? q.includes('1080') || q.includes('720') || q === 'HD'
          ? 'HD'
          : 'Link 1'
        : idx === 1
          ? 'Link 2'
          : idx === 2 && isBd
            ? 'HD BD'
            : `Link ${idx + 1}`;
    return {
      id: srv.id,
      label,
    };
  });

  const sameLabel = ['sports', 'kids', 'movies', 'news', 'documentary', 'music', 'religious'].includes(
    (channel.categoryId || '').toLowerCase(),
  )
    ? channel.categoryName || 'Similar'
    : channel.countryId === 'bangladesh'
      ? 'Bangla TV'
      : channel.countryName || 'Suggested';

  const filterChips: Array<{ id: QuickFilter; label: string }> = [
    { id: 'same', label: sameLabel },
    { id: 'all', label: 'All' },
    { id: 'bangladesh', label: 'BD' },
    { id: 'india', label: 'India' },
    { id: 'sports', label: 'Sports' },
    { id: 'kids', label: 'Kids' },
    { id: 'discovery', label: 'Discovery' },
  ];

  const switcherGrid = (
    <div className="space-y-2.5">
      {/* 4-Column Square Channel Tiles with White Circular Logo Badges (Exact PlayZ TV layout) */}
      {switcherPool.length === 0 ? (
        <p className="text-xs text-slate-400 text-center py-8">
          No channels match your filter.
        </p>
      ) : (
        <div className="grid grid-cols-4 gap-2">
          {switcherPool.slice(0, gridLimit).map((item) => (
            <PlayZCircleTile
              key={item.id}
              name={item.name}
              logoUrl={item.logoUrl}
              active={item.id === channel.id}
              onClick={() => navigate(`/channel/${item.id}`, { replace: true, state: { from: returnUrl } })}
              onMouseEnter={() => {
                const hasDb = (serversByChannel[item.id] || []).some((s) => s.isActive && s.streamUrl.trim());
                if (hasDb || (item.candidateStreamCount || 0) === 0) return;
                const cc = item.countryCode || COUNTRY_CODE_BY_ID[item.countryId] || '';
                const key = `${item.name.toLowerCase().trim()}|${cc.toUpperCase()}`;
                if (readPersistedResolved(key)) return;
                void fetchResolvePlayableDedup(item.name, cc, false)
                  .then((data) => {
                    const list = data.playable && Array.isArray(data.servers) ? data.servers : [];
                    if (!list.length) return;
                    writePersistedResolved(key, {
                      expiresAt: Date.now() + 30 * 60_000,
                      servers: list,
                      officialWebsiteUrl: data.officialWebsiteUrl || '',
                      message: data.message || `Verified ${list.length} live server(s) ready to play.`,
                    });
                  })
                  .catch(() => {});
              }}
            />
          ))}
        </div>
      )}

      {switcherPool.length > gridLimit && (
        <button
          onClick={() => setGridLimit((n) => n + 48)}
          className="w-full py-2.5 rounded-xl bg-[#10141f] border border-[#252d42] hover:border-blue-500/50 text-xs font-medium text-slate-200 cursor-pointer"
        >
          Show More ({switcherPool.length - gridLimit} remaining)
        </button>
      )}

      {/* Subtle Filter + Search below the PlayZ grid so the initial viewport matches the screenshot */}
      <div className="pt-2 space-y-2 border-t border-[#1b2234]">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
          {filterChips.map((chip) => (
            <button
              key={chip.id}
              onClick={() => setQuickFilter(chip.id)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                quickFilter === chip.id
                  ? 'bg-[#142038] border-blue-500 text-white'
                  : 'bg-[#10141f] border-[#252d42] text-slate-300 hover:border-[#394566]'
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={switcherQuery}
              onChange={(e) => setSwitcherQuery(e.target.value)}
              placeholder="Search channel..."
              className="w-full h-9 pl-8 pr-3 rounded-lg bg-[#10141f] border border-[#252d42] focus:border-blue-500 focus:outline-none text-xs text-white placeholder:text-slate-500"
            />
          </div>
          <span className="text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
            {switcherPool.length} ch
          </span>
        </div>
      </div>
    </div>
  );

  const infoAndServers = (
    <div className="space-y-4">
      {/* Channel Info Header */}
      <div className="bg-[#081022] border border-[#162344] rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <ChannelLogo name={channel.name} logoUrl={channel.logoUrl} size="lg" />
            <div className="min-w-0">
              <h1 className="font-display text-xl sm:text-2xl font-bold text-white truncate">
                {channel.name}
              </h1>
              <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
                {channel.broadcaster} · {countryCodeToFlag(channel.countryCode || COUNTRY_CODE_BY_ID[channel.countryId] || '')}{' '}
                {channel.countryName} ·{' '}
                {channelSportMeta ? (
                  <Link
                    to={`/sports?tab=channels&sport=${channelSportMeta.id}`}
                    className="text-cyan-300 hover:underline font-medium"
                  >
                    {channelSportMeta.icon} {channelSportMeta.shortLabel}
                  </Link>
                ) : (
                  channel.categoryName
                )}{' '}
                · {channel.language}
              </p>
              <p className="text-xs text-slate-400 mt-1">
                Status:{' '}
                <span
                  className={
                    channel.status === 'online'
                      ? 'text-emerald-400 font-medium'
                      : channel.status === 'offline' || channel.status === 'error'
                        ? 'text-rose-400 font-medium'
                        : 'text-slate-200 font-medium'
                  }
                >
                  {formatStatusLabel(channel.status)}
                </span>
                {channel.streamFormat !== 'NONE' && ` · ${channel.streamFormat}`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              onClick={() => void handleFavorite()}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                isFav
                  ? 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                  : 'bg-[#0d1730] border-[#1a2b52] text-slate-200 hover:border-cyan-500/40'
              }`}
            >
              <Heart className={`w-3.5 h-3.5 ${isFav ? 'fill-current' : ''}`} />
              {isFav ? 'Favorited' : 'Favorite'}
            </button>

            <button
              onClick={() => setShowReportModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-[#0d1730] border border-[#1a2b52] text-slate-200 hover:border-amber-500/40 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Flag className="w-3.5 h-3.5" />
              Report
            </button>

            {officialUrl && (
              <a
                href={officialUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-[#0d1730] border border-cyan-500/30 text-cyan-200 hover:bg-[#142852] transition-colors whitespace-nowrap"
              >
                Official Site
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}

            {isAdmin && (
              <Link
                to={`/admin/channels?edit=${channel.id}`}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-[#0d1730] border border-cyan-500/35 text-cyan-300 hover:bg-[#142852] whitespace-nowrap"
              >
                <Shield className="w-3.5 h-3.5" />
                Manage
              </Link>
            )}
          </div>
        </div>

        {channel.description && (
          <p className="text-xs sm:text-sm text-slate-300 leading-relaxed pt-3 border-t border-[#14203d]">
            {channel.description}
          </p>
        )}
      </div>

      {/* Configured Stream Servers (1 to 5) */}
      <div className="bg-[#081022] border border-[#162344] rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-cyan-400" />
            <h2 className="font-display font-semibold text-white text-sm sm:text-base">
              {channelSportMeta ? `${channelSportMeta.icon} ${serverPanelHeading}` : serverPanelHeading}
            </h2>
          </div>
          <span className="text-xs text-slate-400 tabular-nums">
            {channelServers.filter((s) => s.isActive && s.streamUrl.trim()).length} active
          </span>
        </div>

        {channelServers.filter((s) => s.isActive && s.streamUrl.trim()).length === 0 ? (
          <div className="space-y-3">
            <p className="text-xs sm:text-sm text-slate-400">
              {autoResolving
                ? `Checking public live stream servers for ${channel.name}...`
                : autoResolveMessage
                  ? autoResolveMessage
                  : channel.lastError
                    ? `Unavailable: ${channel.lastError}`
                    : `${channel.name} is currently Website Only — no verified authorized direct stream is active.`}
            </p>
            <div className="flex flex-wrap items-center gap-2.5">
              {officialUrl && (
                <a
                  href={officialUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#040711] text-xs font-semibold"
                >
                  Open Official Broadcaster
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
              <button
                onClick={() => void handleCheckPublicSources()}
                disabled={publicLookupLoading}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0d1730] border border-[#1a2b52] hover:border-cyan-500/40 text-xs text-slate-200 disabled:opacity-60 cursor-pointer"
              >
                {publicLookupLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400" />
                ) : (
                  <Radio className="w-3.5 h-3.5 text-cyan-400" />
                )}
                Check Public Sources
              </button>
            </div>
            {publicLookupResult && (
              <p className="text-xs text-cyan-200 bg-cyan-500/10 border border-cyan-500/25 rounded-lg px-3 py-2">
                {publicLookupResult.message}
              </p>
            )}
          </div>
        ) : (
          <div className="divide-y divide-[#13203d]">
            {channelServers
              .filter((s) => s.isActive && s.streamUrl.trim())
              .map((srv) => {
                const checked = checkResults[srv.id];
                const isSelected = activeServer?.id === srv.id;
                const displayStatus = checked ? checked.status : srv.lastStatus;

                return (
                  <div key={srv.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-sm">
                        <span className="font-medium text-white">
                          {channelSportId && /^Server\s+\d+$/i.test(srv.serverName.trim())
                            ? getSportServerLabel(channelSportId, srv.serverSlot)
                            : srv.serverName}
                        </span>
                        <span className="text-xs font-mono text-slate-400">
                          {srv.protocol} · {srv.quality || 'Auto'} · P{srv.priority}
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 mt-0.5">
                        {checked ? (
                          <span className={checked.valid ? 'text-emerald-400' : 'text-rose-400'}>
                            {checked.valid ? (
                              <CheckCircle2 className="w-3.5 h-3.5 inline mr-1 -mt-0.5" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5 inline mr-1 -mt-0.5" />
                            )}
                            {checked.message}
                          </span>
                        ) : (
                          <>
                            {formatStatusLabel(displayStatus)}
                            {srv.lastError ? ` — ${srv.lastError}` : ''}
                          </>
                        )}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => void handleCheckServer(srv.id, srv.streamUrl, srv.protocol)}
                        disabled={checkingServerId === srv.id}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#0d1730] border border-[#1a2b52] hover:border-cyan-500/40 text-xs text-slate-200 disabled:opacity-60 cursor-pointer"
                      >
                        {checkingServerId === srv.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400" />
                        ) : (
                          <Radio className="w-3.5 h-3.5 text-cyan-400" />
                        )}
                        Check
                      </button>
                      <button
                        onClick={() => setSelectedServerId(srv.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-cyan-500 text-[#040711]'
                            : 'bg-[#102042] text-cyan-200 hover:bg-[#173063]'
                        }`}
                      >
                        {isSelected ? 'Playing' : 'Play'}
                      </button>
                    </div>
                  </div>
                );
              })}
          </div>
        )}

        {channelSportMeta && sameSportBackupChannels.length > 0 && (
          <div className="pt-3 border-t border-[#13203d] space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-slate-300">
                More {channelSportMeta.icon} {channelSportMeta.shortLabel} Servers
              </span>
              <Link
                to={`/sports?tab=channels&sport=${channelSportMeta.id}`}
                className="text-cyan-400 hover:text-cyan-300 font-medium"
              >
                All {channelSportMeta.shortLabel} →
              </Link>
            </div>
            <div className="flex flex-wrap gap-2">
              {sameSportBackupChannels.map((alt) => (
                <button
                  key={alt.id}
                  onClick={() => navigate(`/channel/${alt.id}`, { replace: true, state: { from: returnUrl } })}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0d1730] hover:bg-[#13254a] border border-[#1d3361] hover:border-cyan-500/40 text-xs text-slate-100 cursor-pointer transition-colors"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                  {alt.name}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="max-w-7xl mx-auto sm:px-6 sm:pt-3 pb-10 bg-[#090b10]">
      {/* Desktop-only subtle Back & Pin bar (mobile matches PlayZ screenshot with Back inside player) */}
      <div className="hidden lg:flex items-center justify-between gap-2 pb-2.5">
        <button
          onClick={handleBack}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#10141f] hover:bg-[#192030] border border-[#252d42] text-xs font-medium text-slate-100 cursor-pointer transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>{backLabel}</span>
        </button>

        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[11px] text-slate-400 truncate">
            {channel.countryName} · {channel.categoryName}
          </span>
          <button
            type="button"
            onClick={() => void handleFavorite()}
            aria-label={isFav ? `Unpin ${channel.name}` : `Pin ${channel.name}`}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isFav
                ? 'bg-amber-500/15 border-amber-400/45 text-amber-300'
                : 'bg-[#10141f] border-[#252d42] text-slate-200 hover:border-amber-400/40'
            }`}
          >
            <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-current' : ''}`} />
            <span>{isFav ? 'Pinned' : 'Pin'}</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 lg:gap-5 items-start">
        {/* LEFT (Desktop) / STICKY TOP (Mobile): Video Player + PlayZ Server Row + Marquee */}
        <div className="lg:col-span-7 space-y-2.5 min-w-0">
          <div className="sticky top-0 z-30 lg:static bg-[#090b10]">
            <VideoPlayer
              channel={channel}
              servers={channelServers}
              selectedServerId={selectedServerId}
              onSelectServer={(sid) => setSelectedServerId(sid)}
              onPrevChannel={prevChannel ? () => navigate(`/channel/${prevChannel.id}`, { replace: true, state: { from: returnUrl } }) : undefined}
              onNextChannel={nextChannel ? () => navigate(`/channel/${nextChannel.id}`, { replace: true, state: { from: returnUrl } }) : undefined}
              onBack={handleBack}
              compactEdge={true}
              autoplay={true}
              mutedStart={appSettings.mutedStart}
              autoFailover={appSettings.autoFailoverEnabled}
              reloadSignal={reloadSignal}
              isAdmin={isAdmin}
              onConfigureServers={() => navigate(`/admin/channels?edit=${channel.id}`)}
              onPlaybackStart={(slot) => void recordWatchHistory(channel, slot)}
              onPlaybackIssue={(iss) => setPlaybackIssue(iss)}
              onPlaybackHealthy={() => setPlaybackIssue(null)}
              onAllServersFailed={() => {
                if (!fallbackLookupTried && activeFirestoreServers.length > 0 && !autoResolving) {
                  setFallbackLookupTried(true);
                  const code = channel.countryCode || COUNTRY_CODE_BY_ID[channel.countryId] || '';
                  const params = new URLSearchParams({ name: channel.name, country: code, fresh: '1' });
                  setAutoResolving(true);
                  fetch(`/api/catalog/resolve-playable?${params.toString()}`)
                    .then((r) => r.json())
                    .then((data: { playable?: boolean; servers?: ResolvedServerResponse[]; message?: string }) => {
                      if (data.playable && Array.isArray(data.servers) && data.servers.length > 0) {
                        const existingUrls = new Set(activeFirestoreServers.map((s) => s.streamUrl.trim()));
                        const freshServers = data.servers.filter((s) => !existingUrls.has(s.streamUrl.trim()));
                        const chosen = freshServers.length > 0 ? freshServers : data.servers;
                        const mapped: StreamServer[] = chosen.map((s) => ({ ...s, channelId: channel.id }));
                        setAiOverrideServers(mapped);
                        setSelectedServerId(mapped[0].id);
                        setAutoResolveMessage(data.message || `Found ${mapped.length} backup live server(s).`);
                        setPlaybackIssue(null);
                      }
                    })
                    .catch(() => {})
                    .finally(() => setAutoResolving(false));
                }
              }}
            />

            {/* Exact PlayZ Refresh + ✓ HD / Link 2 / HD BD Server Bar */}
            <PlayZServerRow
              servers={playZServerButtons}
              selectedServerId={activeServer?.id || null}
              onSelectServer={(sid) => setSelectedServerId(sid)}
              onReload={() => setReloadSignal((n) => n + 1)}
              reloading={autoResolving}
            />

            {/* Slim PlayZ Scrolling Notice Strip */}
            <PlayZMarqueeStrip
              text={`Watching ${channel.name} (${sameLabel}) · Tap here to download the latest app version or share SSM TV with your friends · Auto-failover is active`}
              to="/download"
            />
          </div>

          {/* Mobile Active Panel: 4-Column Auto-Suggested Circular-Logo Grid directly under Marquee */}
          <div className="lg:hidden px-3 pt-0.5 space-y-3">
            {mobilePanel === 'channels' ? switcherGrid : infoAndServers}

            {/* Discreet Bottom Toggle for Info / Pin / Report / Diagnostics */}
            <div className="grid grid-cols-2 rounded-xl overflow-hidden border border-[#222a3d] bg-[#10141f]">
              <button
                onClick={() => setMobilePanel('channels')}
                className={`py-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                  mobilePanel === 'channels'
                    ? 'bg-[#142038] text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {sameLabel} ({switcherPool.length})
              </button>
              <button
                onClick={() => setMobilePanel('info')}
                className={`py-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                  mobilePanel === 'info'
                    ? 'bg-[#142038] text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Info &amp; Pin
              </button>
            </div>
          </div>

          {/* Autonomous AI Playback Doctor (compact, renders only when needed) */}
          <div className="px-3 lg:px-0">
            <AIPlaybackDoctor
              channel={channel}
              issue={playbackIssue}
              autoResolving={autoResolving}
              hasActiveServers={channelServers.some((s) => s.isActive && s.streamUrl.trim().length > 0)}
              currentServerUrls={channelServers.map((s) => s.streamUrl)}
              officialUrl={officialUrl || ''}
              onApplyRepairedServers={(repaired, msg) => {
                setAiOverrideServers(repaired);
                setAutoServers(repaired);
                const firstCors = repaired.find((s) => s.corsAllowed) || repaired[0];
                if (firstCors) setSelectedServerId(firstCors.id);
                if (msg) setAutoResolveMessage(msg);
                setPlaybackIssue(null);
              }}
            />
          </div>

          {/* Desktop Details & Servers below Video */}
          <div className="hidden lg:block">{infoAndServers}</div>
        </div>

        {/* RIGHT (Desktop): Sticky 4-Column Instant Auto-Suggested Channel Grid */}
        <aside className="hidden lg:block lg:col-span-5 bg-[#090b10] border border-[#222a3d] rounded-2xl p-3.5 lg:sticky lg:top-20 max-h-[calc(100vh-6rem)] overflow-y-auto">
          <div className="flex items-center justify-between mb-2.5 px-0.5">
            <h2 className="font-display text-sm font-bold text-white">{sameLabel} Channels</h2>
            <span className="text-[11px] font-mono text-slate-400">{switcherPool.length}</span>
          </div>
          {switcherGrid}
        </aside>
      </div>

      {showReportModal && (
        <ReportModal
          channel={channel}
          activeServerSlot={activeServer?.serverSlot}
          onClose={() => setShowReportModal(false)}
        />
      )}
    </div>
  );
};
