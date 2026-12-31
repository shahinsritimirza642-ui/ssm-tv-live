import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  DEFAULT_APP_SETTINGS,
  INITIAL_CATEGORIES,
  INITIAL_CHANNELS,
  INITIAL_COUNTRIES,
  buildEmptyServerSlots,
} from '../data/initialDirectory';
import { CATEGORY_MAP_FROM_IPTV, COUNTRY_ID_BY_CODE } from '../lib/countryFlags';
import { db, handleFirestoreError, isTransientFirestoreError, OperationType } from '../lib/firebase';
import { useAuth } from './AuthContext';
import type {
  AppSettings,
  Category,
  Channel,
  Country,
  DiscoveredChannel,
  Favorite,
  ReportReason,
  StreamServer,
  WatchHistory,
} from '../types/tv';

interface CatalogContextValue {
  countries: Country[];
  categories: Category[];
  channels: Channel[];
  dbChannels: Channel[];
  serversByChannel: Record<string, StreamServer[]>;
  allServers: StreamServer[];
  favorites: Favorite[];
  favoriteIds: Set<string>;
  watchHistory: WatchHistory[];
  appSettings: AppSettings;
  loading: boolean;
  discoveryLoading: boolean;
  dbConnected: boolean;
  isUsingInitialPreview: boolean;
  dbError: string | null;
  totalGlobalCatalogCount: number;
  totalStreamsIndexed: number;
  channelsWithStreams: number;
  globalSportsCount: number;
  lastRefreshedAt: string | null;
  allCatalogCountries: Array<{ code: string; name: string; flag: string; channelCount: number }>;
  sportsChannels: Channel[];
  sportsCountries: Array<{ code: string; name: string; flag: string; total: number; withStreams: number }>;
  sportsLoading: boolean;
  findChannelById: (id?: string) => Channel | null;
  refreshDiscovery: (force?: boolean) => Promise<{ refreshed: boolean; totalChannels: number; totalStreamsIndexed: number } | null>;
  loadCountryDiscovery: (countryCode: string) => Promise<number>;
  loadSportsDiscovery: (force?: boolean) => Promise<number>;
  toggleFavorite: (channel: Channel) => Promise<void>;
  recordWatchHistory: (channel: Channel, serverSlot?: number) => Promise<void>;
  removeHistoryItem: (historyId: string) => Promise<void>;
  submitReport: (params: {
    channel: Channel;
    serverSlot?: number;
    reason: ReportReason;
    details: string;
  }) => Promise<void>;
  seedInitialDirectory: () => Promise<{ countries: number; categories: number; channels: number; servers: number }>;
}

const CatalogContext = createContext<CatalogContextValue | null>(null);

const PRELOAD_COUNTRY_CODES = [
  'BD', 'IN', 'PK', 'NP', 'LK', 'AF',
  'ZA', 'ZW', 'KE', 'NG', 'GH',
  'AU', 'NZ', 'GB', 'IE',
  'US', 'CA', 'JM', 'TT', 'BR', 'AR', 'MX',
  'AE', 'SA', 'QA', 'KW', 'OM', 'BH',
  'FR', 'DE', 'IT', 'ES', 'PT', 'TR',
  'MY', 'SG', 'ID', 'TH', 'JP', 'KR', 'CN',
];

const CATALOG_CACHE_KEY = 'ssm_tv_catalog_cache_v1';
const CATALOG_CACHE_TTL_MS = 15 * 60_000;

interface CachedCatalogSnapshot {
  expiresAt: number;
  totalGlobalCatalogCount: number;
  totalStreamsIndexed: number;
  channelsWithStreams: number;
  globalSportsCount: number;
  lastRefreshedAt: string | null;
  allCatalogCountries: Array<{ code: string; name: string; flag: string; channelCount: number }>;
  discoveredChannels: Channel[];
}

function readCatalogSnapshot(): CachedCatalogSnapshot | null {
  try {
    const raw = localStorage.getItem(CATALOG_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedCatalogSnapshot;
    if (!parsed || typeof parsed.expiresAt !== 'number' || parsed.expiresAt <= Date.now()) {
      return null;
    }
    if (!Array.isArray(parsed.discoveredChannels)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeCatalogSnapshot(snap: Omit<CachedCatalogSnapshot, 'expiresAt'>) {
  try {
    const payload: CachedCatalogSnapshot = {
      expiresAt: Date.now() + CATALOG_CACHE_TTL_MS,
      ...snap,
      // Cap cached channel objects to keep localStorage lightweight & fast
      discoveredChannels: snap.discoveredChannels.slice(0, 320),
    };
    localStorage.setItem(CATALOG_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage quota errors
  }
}

function discoveredToChannel(d: DiscoveredChannel, idx: number): Channel {
  const mappedCat = CATEGORY_MAP_FROM_IPTV[d.categoryRaw.toLowerCase()] || {
    id: 'general-entertainment',
    name: 'General Entertainment',
  };
  const countryId = COUNTRY_ID_BY_CODE[d.countryCode.toUpperCase()] || 'other-countries';

  return {
    id: d.id,
    name: d.name,
    logoUrl: d.logoUrl,
    countryId,
    countryName: d.countryName,
    countryCode: d.countryCode?.toUpperCase(),
    language: d.language || 'International',
    categoryId: mappedCat.id,
    categoryName: mappedCat.name,
    broadcaster: d.broadcaster || d.name,
    description: d.officialWebsiteUrl
      ? `Official ${d.countryName} ${mappedCat.name.toLowerCase()} broadcaster discovered from the public global TV directory. Visit the official website or verify an authorized direct stream in Admin Panel.`
      : `${d.countryName} ${mappedCat.name.toLowerCase()} broadcaster entry discovered from the public global TV directory.`,
    officialWebsiteUrl: d.officialWebsiteUrl || '',
    streamFormat: 'NONE',
    status: 'no_stream',
    isActive: true,
    isFeatured: idx < 4 && (d.countryCode === 'BD' || d.countryCode === 'IN' || d.countryCode === 'GB'),
    sortOrder: 500 + idx,
    activeServerCount: 0,
    candidateStreamCount: d.candidateStreamCount || 0,
  };
}

export const CatalogProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, authReady, isAdmin } = useAuth();

  const [dbCountries, setDbCountries] = useState<Country[]>([]);
  const [dbCategories, setDbCategories] = useState<Category[]>([]);
  const [dbChannels, setDbChannels] = useState<Channel[]>([]);
  const [dbServers, setDbServers] = useState<StreamServer[]>([]);
  const cachedBoot = useMemo(() => (typeof window !== 'undefined' ? readCatalogSnapshot() : null), []);
  const [discoveredChannels, setDiscoveredChannels] = useState<Channel[]>(cachedBoot?.discoveredChannels || []);
  const [totalGlobalCatalogCount, setTotalGlobalCatalogCount] = useState(cachedBoot?.totalGlobalCatalogCount || 0);
  const [totalStreamsIndexed, setTotalStreamsIndexed] = useState(cachedBoot?.totalStreamsIndexed || 0);
  const [channelsWithStreams, setChannelsWithStreams] = useState(cachedBoot?.channelsWithStreams || 0);
  const [globalSportsCount, setGlobalSportsCount] = useState(cachedBoot?.globalSportsCount || 0);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string | null>(cachedBoot?.lastRefreshedAt || null);
  const [allCatalogCountries, setAllCatalogCountries] = useState<Array<{ code: string; name: string; flag: string; channelCount: number }>>(cachedBoot?.allCatalogCountries || []);
  const [sportsChannels, setSportsChannels] = useState<Channel[]>([]);
  const [sportsCountries, setSportsCountries] = useState<Array<{ code: string; name: string; flag: string; total: number; withStreams: number }>>([]);
  const [sportsLoading, setSportsLoading] = useState(false);
  const [discoveryLoading, setDiscoveryLoading] = useState(false);

  const [favorites, setFavorites] = useState<Favorite[]>([]);
  const [localFavorites, setLocalFavorites] = useState<Favorite[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = localStorage.getItem('ssm_tv_local_favorites_v1');
      if (!raw) return [];
      const parsed = JSON.parse(raw) as Favorite[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [watchHistory, setWatchHistory] = useState<WatchHistory[]>([]);
  const [appSettings, setAppSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);

  const [countriesLoaded, setCountriesLoaded] = useState(false);
  const [categoriesLoaded, setCategoriesLoaded] = useState(false);
  const [channelsLoaded, setChannelsLoaded] = useState(false);
  const [dbConnected, setDbConnected] = useState(true);
  const [dbError, setDbError] = useState<string | null>(null);

  // Public catalog: use one-time bounded reads (with transient retry + online reconnect)
  // for viewers to avoid 5 simultaneous cold-start WebChannel Listen streams;
  // keep live onSnapshot sync only for admins editing the directory.
  useEffect(() => {
    let cancelled = false;
    let retryTimer: number | undefined;
    const unsubscribers: Array<() => void> = [];

    const markTransient = (err: unknown, label: string, setUserMsg?: (m: string) => void) => {
      if (isTransientFirestoreError(err)) {
        if (!cancelled) setDbConnected(false);
        return true;
      }
      console.error(`${label} error:`, err);
      if (setUserMsg && !cancelled) setUserMsg(`Unable to load ${label.toLowerCase()} from Cloud Firestore.`);
      return false;
    };

    const loadPublicCatalogOnce = async (attempt = 0) => {
      const countriesQ = query(collection(db, 'countries'), where('isActive', '==', true), limit(120));
      const categoriesQ = query(collection(db, 'categories'), where('isActive', '==', true), limit(100));
      const channelsQ = query(collection(db, 'channels'), where('isActive', '==', true), limit(500));
      const serversQ = query(collection(db, 'stream_servers'), where('isActive', '==', true), limit(1500));
      const settingsRef = doc(db, 'app_settings', 'global');

      let sawTransient = false;

      const results = await Promise.allSettled([
        getDocs(countriesQ),
        getDocs(categoriesQ),
        getDocs(channelsQ),
        getDocs(serversQ),
        getDoc(settingsRef),
      ]);

      if (cancelled) return;

      const [countriesRes, categoriesRes, channelsRes, serversRes, settingsRes] = results;

      if (countriesRes.status === 'fulfilled') {
        const list = countriesRes.value.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Country, 'id'>) }));
        list.sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999) || a.name.localeCompare(b.name));
        setDbCountries(list);
      } else if (markTransient(countriesRes.reason, 'Countries', setDbError)) {
        sawTransient = true;
      }
      setCountriesLoaded(true);

      if (categoriesRes.status === 'fulfilled') {
        const list = categoriesRes.value.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Category, 'id'>) }));
        list.sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999) || a.name.localeCompare(b.name));
        setDbCategories(list);
      } else if (markTransient(categoriesRes.reason, 'Categories')) {
        sawTransient = true;
      }
      setCategoriesLoaded(true);

      if (channelsRes.status === 'fulfilled') {
        const list = channelsRes.value.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Channel, 'id'>) }));
        list.sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999) || a.name.localeCompare(b.name));
        setDbChannels(list);
      } else if (markTransient(channelsRes.reason, 'Channels', setDbError)) {
        sawTransient = true;
      }
      setChannelsLoaded(true);

      if (serversRes.status === 'fulfilled') {
        const list = serversRes.value.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StreamServer, 'id'>) }));
        list.sort((a, b) => (a.priority ?? a.serverSlot) - (b.priority ?? b.serverSlot) || a.serverSlot - b.serverSlot);
        setDbServers(list);
      } else if (markTransient(serversRes.reason, 'Stream servers')) {
        sawTransient = true;
      }

      if (settingsRes.status === 'fulfilled') {
        if (settingsRes.value.exists()) {
          setAppSettings({
            ...DEFAULT_APP_SETTINGS,
            ...(settingsRes.value.data() as Partial<AppSettings>),
          });
        }
      } else if (markTransient(settingsRes.reason, 'App settings')) {
        sawTransient = true;
      }

      if (!sawTransient) {
        setDbConnected(true);
        setDbError(null);
      } else if (attempt < 2 && typeof window !== 'undefined' && navigator.onLine !== false) {
        retryTimer = window.setTimeout(() => {
          void loadPublicCatalogOnce(attempt + 1);
        }, 4000 * (attempt + 1));
      }
    };

    if (isAdmin) {
      unsubscribers.push(
        onSnapshot(
          query(collection(db, 'countries'), limit(120)),
          (snap) => {
            const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Country, 'id'>) }));
            list.sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999) || a.name.localeCompare(b.name));
            setDbCountries(list);
            setCountriesLoaded(true);
            setDbConnected(true);
            setDbError(null);
          },
          (err) => {
            markTransient(err, 'Countries', setDbError);
            setCountriesLoaded(true);
          },
        ),
        onSnapshot(
          query(collection(db, 'categories'), limit(100)),
          (snap) => {
            const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Category, 'id'>) }));
            list.sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999) || a.name.localeCompare(b.name));
            setDbCategories(list);
            setCategoriesLoaded(true);
            setDbConnected(true);
          },
          (err) => {
            markTransient(err, 'Categories');
            setCategoriesLoaded(true);
          },
        ),
        onSnapshot(
          query(collection(db, 'channels'), limit(500)),
          (snap) => {
            const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Channel, 'id'>) }));
            list.sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999) || a.name.localeCompare(b.name));
            setDbChannels(list);
            setChannelsLoaded(true);
            setDbConnected(true);
            setDbError(null);
          },
          (err) => {
            markTransient(err, 'Channels', setDbError);
            setChannelsLoaded(true);
          },
        ),
        onSnapshot(
          query(collection(db, 'stream_servers'), limit(1500)),
          (snap) => {
            const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StreamServer, 'id'>) }));
            list.sort((a, b) => (a.priority ?? a.serverSlot) - (b.priority ?? b.serverSlot) || a.serverSlot - b.serverSlot);
            setDbServers(list);
          },
          (err) => {
            markTransient(err, 'Stream servers');
          },
        ),
        onSnapshot(
          doc(db, 'app_settings', 'global'),
          (snap) => {
            if (snap.exists()) {
              setAppSettings({
                ...DEFAULT_APP_SETTINGS,
                ...(snap.data() as Partial<AppSettings>),
              });
            }
          },
          (err) => {
            markTransient(err, 'App settings');
          },
        ),
      );
      return () => {
        cancelled = true;
        for (const unsub of unsubscribers) unsub();
      };
    }

    let lastPublicLoadAt = 0;
    let publicLoadInFlight = false;
    const runPublicSync = (attempt = 0) => {
      if (cancelled || publicLoadInFlight) return;
      publicLoadInFlight = true;
      lastPublicLoadAt = Date.now();
      void loadPublicCatalogOnce(attempt).finally(() => {
        publicLoadInFlight = false;
      });
    };

    runPublicSync(0);

    const handleOnline = () => {
      runPublicSync(0);
    };
    const handleVisibility = () => {
      if (
        document.visibilityState === 'visible' &&
        navigator.onLine !== false &&
        Date.now() - lastPublicLoadAt > 60_000
      ) {
        runPublicSync(0);
      }
    };
    const syncTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine !== false) {
        runPublicSync(0);
      }
    }, 5 * 60_000);

    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      cancelled = true;
      if (retryTimer) window.clearTimeout(retryTimer);
      window.clearInterval(syncTimer);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [isAdmin]);

  // Load real global channel metadata (with real broadcaster logos & official URLs) from backend IPTV-org discovery
  const refreshDiscovery = useCallback(async (force = false) => {
    setDiscoveryLoading(true);
    let summary: { refreshed: boolean; totalChannels: number; totalStreamsIndexed: number } | null = null;
    let nextTotalChannels = 0;
    let nextTotalStreams = 0;
    let nextChannelsWithStreams = 0;
    let nextSportsCount = 0;
    let nextFetchedAt: string | null = null;
    let nextCountries: Array<{ code: string; name: string; flag: string; channelCount: number }> = [];
    try {
      if (force) {
        const refreshRes = await fetch('/api/catalog/refresh', { method: 'POST' });
        if (refreshRes.ok) {
          const data = (await refreshRes.json()) as {
            totalChannels?: number;
            totalStreamsIndexed?: number;
            channelsWithStreams?: number;
            fetchedAt?: string;
          };
          if (data.totalChannels) {
            nextTotalChannels = data.totalChannels;
            setTotalGlobalCatalogCount(data.totalChannels);
          }
          if (typeof data.totalStreamsIndexed === 'number') {
            nextTotalStreams = data.totalStreamsIndexed;
            setTotalStreamsIndexed(data.totalStreamsIndexed);
          }
          if (typeof data.channelsWithStreams === 'number') {
            nextChannelsWithStreams = data.channelsWithStreams;
            setChannelsWithStreams(data.channelsWithStreams);
          }
          if (data.fetchedAt) {
            nextFetchedAt = data.fetchedAt;
            setLastRefreshedAt(data.fetchedAt);
          }
          summary = {
            refreshed: true,
            totalChannels: data.totalChannels || 0,
            totalStreamsIndexed: data.totalStreamsIndexed || 0,
          };
        }
      } else {
        const metaRes = await fetch('/api/catalog/meta');
        if (metaRes.ok) {
          const meta = (await metaRes.json()) as {
            totalChannels?: number;
            totalStreamsIndexed?: number;
            channelsWithStreams?: number;
            sportsChannelCount?: number;
            fetchedAt?: string;
            countries?: Array<{ code: string; name: string; flag: string; channelCount: number }>;
          };
          if (meta.totalChannels) {
            nextTotalChannels = meta.totalChannels;
            setTotalGlobalCatalogCount(meta.totalChannels);
          }
          if (typeof meta.totalStreamsIndexed === 'number') {
            nextTotalStreams = meta.totalStreamsIndexed;
            setTotalStreamsIndexed(meta.totalStreamsIndexed);
          }
          if (typeof meta.channelsWithStreams === 'number') {
            nextChannelsWithStreams = meta.channelsWithStreams;
            setChannelsWithStreams(meta.channelsWithStreams);
          }
          if (typeof meta.sportsChannelCount === 'number') {
            nextSportsCount = meta.sportsChannelCount;
            setGlobalSportsCount(meta.sportsChannelCount);
          }
          if (meta.fetchedAt) {
            nextFetchedAt = meta.fetchedAt;
            setLastRefreshedAt(meta.fetchedAt);
          }
          if (Array.isArray(meta.countries)) {
            nextCountries = meta.countries;
            setAllCatalogCountries(meta.countries);
          }
        }
      }

      // Fetch real channels from key countries in parallel batches (safe, cached on server)
      const collected: Channel[] = [];
      const seenNames = new Set<string>();
      const pushItems = (items: DiscoveredChannel[] = []) => {
        for (const item of items) {
          const norm = `${item.name.toLowerCase().trim()}_${item.countryCode}`;
          if (seenNames.has(norm)) continue;
          seenNames.add(norm);
          collected.push(discoveredToChannel(item, collected.length));
        }
      };

      for (let i = 0; i < PRELOAD_COUNTRY_CODES.length; i += 8) {
        const batch = PRELOAD_COUNTRY_CODES.slice(i, i + 8);
        const responses = await Promise.all(
          batch.map((cc) => {
            const perCountryLimit = cc === 'BD' ? 100 : cc === 'IN' ? 120 : cc === 'PK' ? 30 : 12;
            return fetch(`/api/catalog/discover?country=${cc}&limit=${perCountryLimit}`)
              .then((r) => (r.ok ? r.json() : { channels: [] }))
              .catch(() => ({ channels: [] }));
          }),
        );
        for (const payload of responses as Array<{ channels?: DiscoveredChannel[] }>) {
          pushItems(payload.channels);
        }
      }

      // Enrich global sports, Indian Bengali/regional, Cartoon/Kids, and Discovery/Animal/Documentary channels dynamically
      const extraQueries = [
        '/api/catalog/discover?category=sports&limit=80',
        '/api/catalog/discover?country=IN&q=bangla&limit=40',
        '/api/catalog/discover?category=kids&limit=60',
        '/api/catalog/discover?category=animation&limit=40',
        '/api/catalog/discover?category=documentary&limit=60',
        '/api/catalog/discover?q=discovery&limit=40',
        '/api/catalog/discover?q=animal&limit=30',
        '/api/catalog/discover?q=cartoon&limit=40',
        '/api/catalog/discover?q=national%20geographic&limit=30',
        '/api/catalog/discover?q=nickelodeon&limit=30',
      ];
      const extraResults = await Promise.all(
        extraQueries.map((url) =>
          fetch(url)
            .then((r) => (r.ok ? r.json() : { channels: [] }))
            .catch(() => ({ channels: [] })),
        ),
      );
      for (const payload of extraResults as Array<{ channels?: DiscoveredChannel[] }>) {
        pushItems(payload.channels);
      }

      if (collected.length > 0) {
        setDiscoveredChannels(collected);
        writeCatalogSnapshot({
          totalGlobalCatalogCount: nextTotalChannels || summary?.totalChannels || 0,
          totalStreamsIndexed: nextTotalStreams || summary?.totalStreamsIndexed || 0,
          channelsWithStreams: nextChannelsWithStreams,
          globalSportsCount: nextSportsCount,
          lastRefreshedAt: nextFetchedAt || new Date().toISOString(),
          allCatalogCountries: nextCountries,
          discoveredChannels: collected,
        });
      }
      return summary;
    } catch {
      // Keep curated official directory if discovery API is unreachable
      return null;
    } finally {
      setDiscoveryLoading(false);
    }
  }, []);

  const loadCountryDiscovery = useCallback(async (countryCode: string) => {
    const cc = countryCode.toUpperCase().trim();
    if (!/^[A-Z]{2}$/.test(cc)) return 0;
    try {
      const res = await fetch(`/api/catalog/discover?country=${cc}&limit=48`);
      if (!res.ok) return 0;
      const payload = (await res.json()) as { channels?: DiscoveredChannel[] };
      const incoming = (payload.channels || []).map((item, idx) => discoveredToChannel(item, idx));
      setDiscoveredChannels((prev) => {
        const map = new Map<string, Channel>();
        for (const ch of prev) map.set(`${ch.name.toLowerCase().trim()}_${ch.countryId}`, ch);
        for (const ch of incoming) {
          const key = `${ch.name.toLowerCase().trim()}_${ch.countryId}`;
          if (!map.has(key)) map.set(key, ch);
        }
        return Array.from(map.values());
      });
      return incoming.length;
    } catch {
      return 0;
    }
  }, []);

  const loadSportsDiscovery = useCallback(async (force = false) => {
    if (!force && sportsChannels.length > 0) return sportsChannels.length;
    setSportsLoading(true);
    try {
      const res = await fetch('/api/catalog/sports?limit=2500');
      if (!res.ok) return 0;
      const payload = (await res.json()) as {
        totalSports?: number;
        countries?: Array<{ code: string; name: string; flag: string; total: number; withStreams: number }>;
        channels?: DiscoveredChannel[];
      };
      const incoming = (payload.channels || []).map((item, idx) => discoveredToChannel(item, idx));
      setSportsChannels(incoming);
      if (Array.isArray(payload.countries)) {
        setSportsCountries(payload.countries);
      }
      if (typeof payload.totalSports === 'number') {
        setGlobalSportsCount(payload.totalSports);
      }
      // Also merge the top stream-backed sports entries into discoveredChannels for HomePage shelves
      const topStreamable = incoming.filter((c) => (c.candidateStreamCount || 0) > 0).slice(0, 120);
      setDiscoveredChannels((prev) => {
        const map = new Map<string, Channel>();
        for (const ch of prev) map.set(`${ch.name.toLowerCase().trim()}_${ch.countryId}`, ch);
        for (const ch of topStreamable) {
          const key = `${ch.name.toLowerCase().trim()}_${ch.countryId}`;
          if (!map.has(key)) map.set(key, ch);
        }
        return Array.from(map.values());
      });
      return incoming.length;
    } catch {
      return 0;
    } finally {
      setSportsLoading(false);
    }
  }, [sportsChannels.length]);

  useEffect(() => {
    if (cachedBoot && cachedBoot.discoveredChannels.length > 0) return;
    void refreshDiscovery();
  }, [cachedBoot, refreshDiscovery]);

  // User-scoped favorites & watch history
  const uid = user?.uid;
  useEffect(() => {
    if (!authReady || !uid) {
      setFavorites([]);
      setWatchHistory([]);
      return;
    }

    const favQ = query(collection(db, 'favorites'), where('userId', '==', uid), limit(150));
    const unsubFav = onSnapshot(
      favQ,
      (snap) => {
        setFavorites(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Favorite, 'id'>) })));
      },
      (err) => {
        if (!isTransientFirestoreError(err)) {
          console.error('Favorites listener error:', err);
        }
      },
    );

    const histQ = query(collection(db, 'watch_history'), where('userId', '==', uid), limit(100));
    const unsubHist = onSnapshot(
      histQ,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WatchHistory, 'id'>) }));
        list.sort((a, b) => {
          const ta = (a.watchedAt as { toMillis?: () => number })?.toMillis?.() ?? 0;
          const tb = (b.watchedAt as { toMillis?: () => number })?.toMillis?.() ?? 0;
          return tb - ta;
        });
        setWatchHistory(list);
      },
      (err) => {
        if (!isTransientFirestoreError(err)) {
          console.error('History listener error:', err);
        }
      },
    );

    return () => {
      unsubFav();
      unsubHist();
    };
  }, [authReady, uid]);

  const loading = !(countriesLoaded && categoriesLoaded && channelsLoaded);
  const isUsingInitialPreview = !loading && dbChannels.length === 0;

  // Merge countries so all 29 global regions are available
  const countries = useMemo(() => {
    const map = new Map<string, Country>();
    for (const c of INITIAL_COUNTRIES) map.set(c.id, c);
    for (const c of dbCountries) map.set(c.id, c);
    return Array.from(map.values()).sort(
      (a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999) || a.name.localeCompare(b.name),
    );
  }, [dbCountries]);

  const categories = dbCategories.length > 0 ? dbCategories : INITIAL_CATEGORIES;

  // Merge order: Firestore (highest priority, preserves manual edits & verified streams)
  //            → Curated Official Directory (fills missing logo from discovered metadata)
  //            → Live Discovered Global Catalog (real IPTV-org metadata & logos)
  const channels = useMemo(() => {
    const byId = new Map<string, Channel>();
    const byNormName = new Map<string, string>();

    const logoByNorm = new Map<string, string>();
    const siteByNorm = new Map<string, string>();
    const streamCountByNorm = new Map<string, number>();
    for (const d of discoveredChannels) {
      const normKey = `${d.name.toLowerCase().trim()}_${d.countryId}`;
      if (d.logoUrl) {
        logoByNorm.set(normKey, d.logoUrl);
        logoByNorm.set(d.name.toLowerCase().trim(), d.logoUrl);
      }
      if (d.officialWebsiteUrl) {
        siteByNorm.set(normKey, d.officialWebsiteUrl);
      }
      if (d.candidateStreamCount) {
        streamCountByNorm.set(normKey, Math.max(streamCountByNorm.get(normKey) || 0, d.candidateStreamCount));
        const nameOnly = d.name.toLowerCase().trim();
        streamCountByNorm.set(nameOnly, Math.max(streamCountByNorm.get(nameOnly) || 0, d.candidateStreamCount));
      }
    }

    const addChannel = (ch: Channel) => {
      const normKey = `${ch.name.toLowerCase().trim()}_${ch.countryId}`;
      if (byId.has(ch.id) || byNormName.has(normKey)) return;
      const enrichedLogo =
        ch.logoUrl || logoByNorm.get(normKey) || logoByNorm.get(ch.name.toLowerCase().trim()) || '';
      const enrichedSite = ch.officialWebsiteUrl || siteByNorm.get(normKey) || '';
      const enrichedStreamCount =
        ch.candidateStreamCount ||
        streamCountByNorm.get(normKey) ||
        streamCountByNorm.get(ch.name.toLowerCase().trim()) ||
        0;
      byId.set(ch.id, {
        ...ch,
        ...(enrichedLogo ? { logoUrl: enrichedLogo } : {}),
        ...(enrichedSite ? { officialWebsiteUrl: enrichedSite } : {}),
        ...(enrichedStreamCount ? { candidateStreamCount: enrichedStreamCount } : {}),
      });
      byNormName.set(normKey, ch.id);
    };

    for (const ch of dbChannels) addChannel(ch);
    for (const ch of INITIAL_CHANNELS) addChannel(ch);
    for (const ch of discoveredChannels) addChannel(ch);

    return Array.from(byId.values());
  }, [dbChannels, discoveredChannels]);

  const serversByChannel = useMemo(() => {
    const map: Record<string, StreamServer[]> = {};
    for (const srv of dbServers) {
      if (!map[srv.channelId]) map[srv.channelId] = [];
      map[srv.channelId].push(srv);
    }
    for (const chId of Object.keys(map)) {
      map[chId].sort((a, b) => (a.priority ?? a.serverSlot) - (b.priority ?? b.serverSlot) || a.serverSlot - b.serverSlot);
    }
    return map;
  }, [dbServers]);

  const effectiveFavorites = user ? favorites : localFavorites;
  const favoriteIds = useMemo(
    () => new Set(effectiveFavorites.map((f) => f.channelId)),
    [effectiveFavorites],
  );

  const toggleFavorite = useCallback(
    async (channel: Channel) => {
      if (!user) {
        setLocalFavorites((prev) => {
          const exists = prev.some((f) => f.channelId === channel.id);
          const next = exists
            ? prev.filter((f) => f.channelId !== channel.id)
            : [
                {
                  id: `local_${channel.id}`,
                  userId: 'local',
                  channelId: channel.id,
                  channelName: channel.name.slice(0, 120),
                  countryName: channel.countryName.slice(0, 80),
                  categoryName: channel.categoryName.slice(0, 80),
                  ...(channel.logoUrl ? { logoUrl: channel.logoUrl.slice(0, 512) } : {}),
                },
                ...prev,
              ].slice(0, 100);
          try {
            localStorage.setItem('ssm_tv_local_favorites_v1', JSON.stringify(next));
          } catch {
            // ignore storage quota errors
          }
          return next;
        });
        return;
      }
      const favId = `${user.uid}_${channel.id}`;
      const ref = doc(db, 'favorites', favId);
      try {
        if (favoriteIds.has(channel.id)) {
          await deleteDoc(ref);
        } else {
          await setDoc(ref, {
            id: favId,
            userId: user.uid,
            channelId: channel.id,
            channelName: channel.name.slice(0, 120),
            countryName: channel.countryName.slice(0, 80),
            categoryName: channel.categoryName.slice(0, 80),
            ...(channel.logoUrl ? { logoUrl: channel.logoUrl.slice(0, 512) } : {}),
            createdAt: serverTimestamp(),
          });
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `favorites/${favId}`);
      }
    },
    [user, favoriteIds],
  );

  const recordWatchHistory = useCallback(
    async (channel: Channel, serverSlot?: number) => {
      if (!user) return;
      const histId = `${user.uid}_${channel.id}`;
      const ref = doc(db, 'watch_history', histId);
      try {
        await setDoc(ref, {
          id: histId,
          userId: user.uid,
          channelId: channel.id,
          channelName: channel.name.slice(0, 120),
          countryName: channel.countryName.slice(0, 80),
          categoryName: channel.categoryName.slice(0, 80),
          ...(channel.logoUrl ? { logoUrl: channel.logoUrl.slice(0, 512) } : {}),
          ...(typeof serverSlot === 'number' ? { lastServerSlot: serverSlot } : {}),
          watchedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        console.error('Watch history save failed:', error);
      }
    },
    [user],
  );

  const removeHistoryItem = useCallback(async (historyId: string) => {
    try {
      await deleteDoc(doc(db, 'watch_history', historyId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `watch_history/${historyId}`);
    }
  }, []);

  const submitReport = useCallback(
    async (params: { channel: Channel; serverSlot?: number; reason: ReportReason; details: string }) => {
      if (!user) throw new Error('Please sign in to submit a broken stream report.');
      const reportId = `rpt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const ref = doc(db, 'reports', reportId);
      try {
        await setDoc(ref, {
          id: reportId,
          channelId: params.channel.id,
          channelName: params.channel.name.slice(0, 120),
          ...(typeof params.serverSlot === 'number' ? { serverSlot: params.serverSlot } : {}),
          reason: params.reason,
          details: params.details.trim().slice(0, 1000),
          reporterId: user.uid,
          status: 'open',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, `reports/${reportId}`);
      }
    },
    [user],
  );

  // Safe idempotent directory seed: preserves existing manual channels & edits via merge
  const seedInitialDirectory = useCallback(async () => {
    if (!isAdmin) throw new Error('Only authorized administrators can seed the directory.');

    const existingIds = new Set(dbChannels.map((c) => c.id));
    const batch1 = writeBatch(db);

    for (const c of INITIAL_COUNTRIES) {
      batch1.set(
        doc(db, 'countries', c.id),
        {
          id: c.id,
          name: c.name,
          code: c.code,
          region: c.region || '',
          sortOrder: c.sortOrder,
          isActive: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    }

    for (const cat of INITIAL_CATEGORIES) {
      batch1.set(
        doc(db, 'categories', cat.id),
        {
          id: cat.id,
          name: cat.name,
          slug: cat.slug,
          description: cat.description || '',
          sortOrder: cat.sortOrder,
          isActive: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    }

    let createdChannels = 0;
    const newlyCreatedIds: string[] = [];
    for (const ch of INITIAL_CHANNELS) {
      if (existingIds.has(ch.id)) continue; // Never overwrite manually edited channels!
      batch1.set(doc(db, 'channels', ch.id), {
        id: ch.id,
        name: ch.name,
        logoUrl: ch.logoUrl || '',
        countryId: ch.countryId,
        countryName: ch.countryName,
        language: ch.language,
        categoryId: ch.categoryId,
        categoryName: ch.categoryName,
        broadcaster: ch.broadcaster,
        description: ch.description,
        officialWebsiteUrl: ch.officialWebsiteUrl,
        streamFormat: 'NONE',
        status: 'no_stream',
        isActive: true,
        isFeatured: Boolean(ch.isFeatured),
        sortOrder: ch.sortOrder ?? 99,
        activeServerCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      createdChannels += 1;
      newlyCreatedIds.push(ch.id);
    }

    batch1.set(
      doc(db, 'app_settings', 'global'),
      {
        ...DEFAULT_APP_SETTINGS,
        directorySeeded: true,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );

    try {
      await batch1.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'batch_seed_directory');
    }

    const serverEntries = newlyCreatedIds.flatMap((id) => buildEmptyServerSlots(id));
    for (let i = 0; i < serverEntries.length; i += 200) {
      const slice = serverEntries.slice(i, i + 200);
      const srvBatch = writeBatch(db);
      for (const s of slice) {
        srvBatch.set(doc(db, 'stream_servers', s.id), {
          ...s,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await srvBatch.commit();
    }

    return {
      countries: INITIAL_COUNTRIES.length,
      categories: INITIAL_CATEGORIES.length,
      channels: createdChannels,
      servers: serverEntries.length,
    };
  }, [isAdmin, dbChannels]);

  const findChannelById = useCallback(
    (id?: string): Channel | null => {
      if (!id) return null;
      const raw = id.trim();
      const lower = raw.toLowerCase();
      const norm = (val: string) =>
        val
          .toLowerCase()
          .replace(/\+/g, ' plus ')
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '');
      const targetNorm = norm(raw);

      return (
        channels.find((c) => c.id === raw || c.id.toLowerCase() === lower) ||
        sportsChannels.find((c) => c.id === raw || c.id.toLowerCase() === lower) ||
        channels.find((c) => norm(c.name) === targetNorm || norm(c.id) === targetNorm) ||
        sportsChannels.find((c) => norm(c.name) === targetNorm || norm(c.id) === targetNorm) ||
        INITIAL_CHANNELS.find((c) => c.id === raw || norm(c.name) === targetNorm) ||
        null
      );
    },
    [channels, sportsChannels],
  );

  return (
    <CatalogContext.Provider
      value={{
        countries,
        categories,
        channels,
        dbChannels,
        serversByChannel,
        allServers: dbServers,
        favorites: effectiveFavorites,
        favoriteIds,
        watchHistory,
        appSettings,
        loading,
        discoveryLoading,
        dbConnected,
        isUsingInitialPreview,
        dbError,
        totalGlobalCatalogCount,
        totalStreamsIndexed,
        channelsWithStreams,
        globalSportsCount,
        lastRefreshedAt,
        allCatalogCountries,
        sportsChannels,
        sportsCountries,
        sportsLoading,
        findChannelById,
        refreshDiscovery,
        loadCountryDiscovery,
        loadSportsDiscovery,
        toggleFavorite,
        recordWatchHistory,
        removeHistoryItem,
        submitReport,
        seedInitialDirectory,
      }}
    >
      {children}
    </CatalogContext.Provider>
  );
};

export function useCatalog() {
  const ctx = useContext(CatalogContext);
  if (!ctx) throw new Error('useCatalog must be used inside CatalogProvider');
  return ctx;
}
