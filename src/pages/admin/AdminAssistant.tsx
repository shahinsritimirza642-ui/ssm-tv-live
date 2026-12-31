import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  ImagePlus,
  Loader2,
  Play,
  PlusCircle,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Wrench,
} from 'lucide-react';
import {
  collection,
  doc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { useCatalog } from '../../context/CatalogContext';
import { CATEGORY_MAP_FROM_IPTV, COUNTRY_CODE_BY_ID, COUNTRY_ID_BY_CODE } from '../../lib/countryFlags';
import { db } from '../../lib/firebase';
import { formatStatusLabel, slugifyId, validateStreamViaServer } from '../../lib/validators';
import type {
  Channel,
  DiscoveredChannel,
  StreamProtocol,
  StreamReport,
  StreamServer,
} from '../../types/tv';

interface AssistantLogEntry {
  id: string;
  ts: string;
  level: 'info' | 'repaired' | 'added' | 'offline' | 'skipped' | 'error';
  channel?: string;
  message: string;
}

interface AssistantMessage {
  id: string;
  role: 'assistant' | 'admin';
  text: string;
  ts: string;
}

interface AutoMonitorConfig {
  enabled: boolean;
  intervalMinutes: 15 | 30 | 60;
  autoRepairOnScan: boolean;
  lastRunAt: string | null;
}

interface ResolvePlayablePayload {
  found?: boolean;
  playable?: boolean;
  tvgId?: string;
  name?: string;
  officialWebsiteUrl?: string;
  logoUrl?: string;
  message?: string;
  servers?: Array<{
    id: string;
    serverSlot: number;
    serverName: string;
    streamUrl: string;
    protocol: StreamProtocol;
    quality: string;
    priority: number;
    isActive: boolean;
    corsAllowed?: boolean;
    lastStatus: 'online';
    lastHttpCode?: number;
    lastLatencyMs?: number;
    lastError?: string;
    lastCheckedAt?: string;
  }>;
}

const STORAGE_CONFIG_KEY = 'ssm_tv_assistant_config_v1';
const STORAGE_LOGS_KEY = 'ssm_tv_assistant_logs_v1';
const STORAGE_PENDING_KEY = 'ssm_tv_ai_pending_v1';

interface AiDiscoveredCandidate {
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
    protocol: StreamProtocol;
    quality: string;
    corsAllowed?: boolean;
    lastHttpCode?: number;
    lastLatencyMs?: number;
  }>;
}

function loadSavedPending(): AiDiscoveredCandidate[] {
  try {
    const raw = localStorage.getItem(STORAGE_PENDING_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as AiDiscoveredCandidate[];
    return Array.isArray(parsed) ? parsed.slice(0, 60) : [];
  } catch {
    return [];
  }
}

interface ServerMonitorBackup {
  id: string;
  serverSlot: number;
  serverName: string;
  streamUrl: string;
  protocol: StreamProtocol;
  quality: string;
  priority: number;
  isActive: boolean;
  corsAllowed: boolean;
  lastStatus: 'online';
  lastHttpCode?: number;
  lastLatencyMs: number;
  lastError: string;
  lastCheckedAt: string;
}

interface ServerMonitorReport {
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
  backupServers: ServerMonitorBackup[];
}

interface ServerMonitorStatus {
  enabled: boolean;
  intervalMinutes: 5 | 10 | 15 | 30 | 60;
  running: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  syncedAt: string | null;
  monitoredCount: number;
  stats: {
    total: number;
    online: number;
    offline: number;
    rateLimited: number;
    noStream: number;
    backupReady: number;
  };
  reports: ServerMonitorReport[];
  logs: Array<{ ts: string; level: string; channel?: string; message: string }>;
}

const DEFAULT_CONFIG: AutoMonitorConfig = {
  enabled: false,
  intervalMinutes: 30,
  autoRepairOnScan: true,
  lastRunAt: null,
};

function sanitizeFirestoreId(raw: string, maxLen = 80): string {
  const cleaned = raw
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen);
  return cleaned || `item-${Date.now()}`;
}

function safeHttpUrl(url?: string, maxLen = 512): string {
  if (!url) return '';
  const trimmed = url.trim();
  if (!/^https?:\/\/.+/i.test(trimmed)) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.toString().slice(0, maxLen);
  } catch {
    return '';
  }
}

function loadSavedConfig(): AutoMonitorConfig {
  try {
    const raw = localStorage.getItem(STORAGE_CONFIG_KEY);
    if (!raw) return DEFAULT_CONFIG;
    const parsed = JSON.parse(raw) as Partial<AutoMonitorConfig>;
    return {
      enabled: Boolean(parsed.enabled),
      intervalMinutes:
        parsed.intervalMinutes === 15 || parsed.intervalMinutes === 60 ? parsed.intervalMinutes : 30,
      autoRepairOnScan: parsed.autoRepairOnScan !== false,
      lastRunAt: typeof parsed.lastRunAt === 'string' ? parsed.lastRunAt : null,
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

function loadSavedLogs(): AssistantLogEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_LOGS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as AssistantLogEntry[];
    return Array.isArray(parsed) ? parsed.slice(0, 80) : [];
  } catch {
    return [];
  }
}

function formatTime(iso: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Never';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

const AUTO_ADD_PRESETS: Record<string, { label: string; urls: string[]; maxAdd: number }> = {
  bangladesh: {
    label: 'Bangladesh',
    urls: ['/api/catalog/discover?country=BD&limit=40'],
    maxAdd: 12,
  },
  india: {
    label: 'India & Bangla',
    urls: [
      '/api/catalog/discover?country=IN&q=bangla&limit=25',
      '/api/catalog/discover?country=IN&limit=35',
    ],
    maxAdd: 12,
  },
  sports: {
    label: 'Sports & Cricket',
    urls: ['/api/catalog/discover?category=sports&limit=40'],
    maxAdd: 12,
  },
  kids: {
    label: 'Kids & Cartoons',
    urls: [
      '/api/catalog/discover?category=kids&limit=25',
      '/api/catalog/discover?q=cartoon&limit=20',
      '/api/catalog/discover?category=animation&limit=20',
    ],
    maxAdd: 12,
  },
  discovery: {
    label: 'Discovery & Animal',
    urls: [
      '/api/catalog/discover?q=discovery&limit=20',
      '/api/catalog/discover?q=animal&limit=20',
      '/api/catalog/discover?category=documentary&limit=25',
    ],
    maxAdd: 12,
  },
  all: {
    label: 'Global Priority Mix',
    urls: [
      '/api/catalog/discover?country=BD&limit=30',
      '/api/catalog/discover?country=IN&q=bangla&limit=15',
      '/api/catalog/discover?category=sports&limit=25',
      '/api/catalog/discover?category=kids&limit=20',
      '/api/catalog/discover?q=discovery&limit=15',
      '/api/catalog/discover?q=animal&limit=15',
    ],
    maxAdd: 15,
  },
};

export const AdminAssistant: React.FC = () => {
  const {
    channels,
    dbChannels,
    allServers,
    serversByChannel,
    refreshDiscovery,
    discoveryLoading,
    totalGlobalCatalogCount,
    totalStreamsIndexed,
  } = useCatalog();

  const [config, setConfig] = useState<AutoMonitorConfig>(loadSavedConfig);
  const [logs, setLogs] = useState<AssistantLogEntry[]>(loadSavedLogs);
  const [pendingQueue, setPendingQueue] = useState<AiDiscoveredCandidate[]>(loadSavedPending);
  const [discoverRegion, setDiscoverRegion] = useState('bangladesh');
  const [discoverCategory, setDiscoverCategory] = useState('all');
  const [discoverQuery, setDiscoverQuery] = useState('');
  const [discovering, setDiscovering] = useState(false);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [openReports, setOpenReports] = useState<StreamReport[]>([]);
  const [serverMonitor, setServerMonitor] = useState<ServerMonitorStatus | null>(null);
  const [monitorBusy, setMonitorBusy] = useState(false);
  const [applyingBackupId, setApplyingBackupId] = useState<string | null>(null);
  const [applyingAllBackups, setApplyingAllBackups] = useState(false);
  const lastMonitorSyncSigRef = useRef('');
  const [runningTask, setRunningTask] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number; label: string } | null>(null);
  const [commandInput, setCommandInput] = useState('');
  const [messages, setMessages] = useState<AssistantMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      ts: new Date().toISOString(),
      text:
        'স্বাগতম! আমি আপনার SSM TV স্মার্ট চ্যানেল ও মনিটরিং অ্যাসিস্ট্যান্ট। আমি বাংলাদেশ, ভারত, কলকাতা, পাকিস্তান, শ্রীলঙ্কা, অস্ট্রেলিয়া, দক্ষিণ আফ্রিকা, ইংল্যান্ড, নিউজিল্যান্ড, ওয়েস্ট ইন্ডিজ ও আন্তর্জাতিক চ্যানেল খুঁজে যাচাই করতে পারি। কোনো ভুয়া URL তৈরি করি না—URL না পেলে সেটিকে "Missing URL" দেখাই এবং আপনার অনুমোদন (Approval) ছাড়া পাবলিক অ্যাপে যুক্ত করি না।\n\nউপরের AI Channel Discovery প্যানেল থেকে খুঁজুন বা এখানে বাংলা/ইংরেজিতে লিখুন।',
    },
  ]);

  const abortRef = useRef(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PENDING_KEY, JSON.stringify(pendingQueue.slice(0, 60)));
    } catch {
      // ignore storage errors
    }
  }, [pendingQueue]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_CONFIG_KEY, JSON.stringify(config));
    } catch {
      // ignore storage errors
    }
  }, [config]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_LOGS_KEY, JSON.stringify(logs.slice(0, 80)));
    } catch {
      // ignore storage errors
    }
  }, [logs]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const loadOpenReports = useCallback(async () => {
    try {
      const snap = await getDocs(query(collection(db, 'reports'), where('status', '==', 'open')));
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StreamReport, 'id'>) }));
      setOpenReports(list);
      return list;
    } catch {
      return [] as StreamReport[];
    }
  }, []);

  useEffect(() => {
    void loadOpenReports();
  }, [loadOpenReports]);

  const addLog = useCallback(
    (level: AssistantLogEntry['level'], message: string, channel?: string) => {
      const entry: AssistantLogEntry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        ts: new Date().toISOString(),
        level,
        message,
        ...(channel ? { channel } : {}),
      };
      setLogs((prev) => [entry, ...prev].slice(0, 80));
    },
    [],
  );

  const pushMessage = useCallback((role: AssistantMessage['role'], text: string) => {
    setMessages((prev) => [
      ...prev.slice(-40),
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        role,
        text,
        ts: new Date().toISOString(),
      },
    ]);
  }, []);

  // Real AI Smart Channel Discovery → routes into Admin Approval Queue (never auto-publishes fake/unverified URLs)
  const runSmartAiDiscovery = useCallback(
    async (overrideRegion?: string, overrideCat?: string, overrideQ?: string) => {
      if (discovering || runningTask) return;
      const targetRegion = overrideRegion || discoverRegion;
      const targetCat = overrideCat || discoverCategory;
      const targetQ = overrideQ !== undefined ? overrideQ : discoverQuery;

      setDiscovering(true);
      addLog('info', `AI Discovery চলছে (${targetRegion} / ${targetCat})...`);
      try {
        const res = await fetch('/api/admin/ai-discover-channels', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            region: targetRegion,
            category: targetCat,
            query: targetQ,
            existingNames: dbChannels.map((c) => c.name),
            existingIds: dbChannels.map((c) => c.id),
            maxResults: 12,
          }),
        });
        if (!res.ok) {
          const errData = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errData.error || `HTTP ${res.status}`);
        }
        const data = (await res.json()) as {
          region: string;
          aiUsed?: boolean;
          verifiedCount: number;
          missingCount: number;
          offlineCount: number;
          candidates: AiDiscoveredCandidate[];
        };

        const fresh = (data.candidates || []).filter(
          (c) =>
            !dbChannels.some(
              (existing) =>
                existing.id === c.id ||
                existing.name.toLowerCase().trim() === c.name.toLowerCase().trim(),
            ),
        );

        setPendingQueue((prev) => {
          const existingIds = new Set(prev.map((p) => p.id));
          const merged = [...fresh.filter((f) => !existingIds.has(f.id)), ...prev];
          return merged.slice(0, 60);
        });

        const summary = `${data.region} (${targetCat}) স্ক্যান সম্পন্ন${data.aiUsed ? ' [Gemini AI + Live Probe]' : ' [Catalog + Live Probe]'}:\n• Verified Live URL: ${data.verifiedCount}টি\n• Missing URL: ${data.missingCount}টি\n• Offline: ${data.offlineCount}টি\n\nনতুন চ্যানেলগুলো নিচের Approval Queue-তে রাখা হয়েছে। Approve করলেই শুধু পাবলিক অ্যাপে যুক্ত হবে।`;
        pushMessage('assistant', summary);
        addLog(
          'added',
          `${data.region}: ${data.verifiedCount}টি লাইভ, ${data.missingCount}টি Missing URL, ${data.offlineCount}টি Offline পাওয়া গেছে।`,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Discovery failed.';
        addLog('error', msg);
        pushMessage('assistant', `AI Discovery ব্যর্থ হয়েছে: ${msg}`);
      } finally {
        setDiscovering(false);
      }
    },
    [addLog, dbChannels, discoverCategory, discoverQuery, discoverRegion, discovering, pushMessage, runningTask],
  );

  // Approve a candidate into Firestore (publishActive=true only allowed when verified_live!)
  const handleApproveCandidate = useCallback(
    async (cand: AiDiscoveredCandidate, publishActive: boolean) => {
      if (publishActive && (cand.checkStatus !== 'verified_live' || cand.servers.length === 0)) {
        addLog('skipped', 'URL যাচাই ছাড়া Active করা যাবে না — কেবল Pending হিসেবে রাখা যাবে।', cand.name);
        return;
      }
      setApprovingId(cand.id);
      try {
        const channelId = sanitizeFirestoreId(cand.id || slugifyId(`${cand.name}-${cand.countryCode}`), 80);
        const countryId = COUNTRY_ID_BY_CODE[cand.countryCode.toUpperCase()] || 'other-countries';
        const validServers = cand.servers.filter((s) => safeHttpUrl(s.streamUrl, 1024));
        const primary = validServers[0];
        const primaryProtocol =
          publishActive && primary
            ? primary.protocol === 'MP4' || primary.protocol === 'DASH'
              ? primary.protocol
              : 'HLS'
            : 'NONE';

        await setDoc(doc(db, 'channels', channelId), {
          id: channelId,
          name: cand.name.slice(0, 120),
          logoUrl: safeHttpUrl(cand.logoUrl, 512),
          countryId,
          countryName: (cand.countryName || 'International').slice(0, 80),
          language: (cand.language || 'International').slice(0, 60),
          categoryId: cand.categoryId || 'entertainment',
          categoryName: cand.categoryName || 'Entertainment',
          broadcaster: cand.name.slice(0, 120),
          description: `${cand.countryName} ${cand.categoryName} channel — ${publishActive ? 'verified & approved via AI Assistant' : 'saved as pending review (Missing/Unverified URL)'}.`,
          officialWebsiteUrl: safeHttpUrl(cand.officialWebsiteUrl, 512),
          streamFormat: primaryProtocol,
          status: publishActive ? 'online' : cand.checkStatus === 'offline' ? 'offline' : 'checking',
          isActive: publishActive,
          isFeatured: false,
          sortOrder: 95,
          activeServerCount: publishActive ? Math.min(validServers.length, 5) : 0,
          lastCheckedAt: new Date().toISOString(),
          lastError: publishActive ? '' : cand.message.slice(0, 260),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        if (publishActive && validServers.length > 0) {
          for (let i = 0; i < Math.min(validServers.length, 5); i += 1) {
            const s = validServers[i];
            const slot = i + 1;
            const srvId = sanitizeFirestoreId(`${channelId}-s${slot}`, 100);
            const srvPayload: Record<string, unknown> = {
              id: srvId,
              channelId,
              serverSlot: slot,
              serverName: (s.serverName || `Server ${slot}`).slice(0, 80),
              streamUrl: safeHttpUrl(s.streamUrl, 1024),
              protocol: s.protocol === 'MP4' || s.protocol === 'DASH' ? s.protocol : 'HLS',
              quality: (s.quality || 'Auto').slice(0, 32),
              priority: slot,
              isActive: true,
              lastStatus: 'online',
              lastError: '',
              lastCheckedAt: new Date().toISOString(),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            };
            if (typeof s.lastHttpCode === 'number') srvPayload.lastHttpCode = s.lastHttpCode;
            if (typeof s.lastLatencyMs === 'number') srvPayload.lastLatencyMs = s.lastLatencyMs;
            await setDoc(doc(db, 'stream_servers', srvId), srvPayload);
          }
        }

        setPendingQueue((prev) => prev.filter((p) => p.id !== cand.id));
        addLog(
          publishActive ? 'added' : 'info',
          publishActive
            ? `অনুমোদিত ও পাবলিক অ্যাপে লাইভ করা হয়েছে (${validServers.length}টি সার্ভার)`
            : 'Pending হিসেবে Firestore-এ সংরক্ষিত (Public App-এ লুকানো)',
          cand.name,
        );
      } catch (err) {
        addLog('error', err instanceof Error ? err.message : 'Approve failed', cand.name);
      } finally {
        setApprovingId(null);
      }
    },
    [addLog],
  );

  const healthStats = useMemo(() => {
    const dbTotal = dbChannels.length;
    const online = dbChannels.filter((c) => c.status === 'online').length;
    const offline = dbChannels.filter((c) => c.status === 'offline' || c.status === 'error').length;
    const authLocked = dbChannels.filter((c) => c.status === 'drm_protected').length;
    const websiteOnly = dbChannels.filter((c) => c.status === 'no_stream').length;
    const missingLogos = dbChannels.filter((c) => !c.logoUrl || !c.logoUrl.trim()).length;
    const problemList = dbChannels.filter(
      (c) =>
        c.status === 'offline' ||
        c.status === 'error' ||
        c.status === 'drm_protected' ||
        (c.status === 'no_stream' && !c.activeServerCount),
    );
    const activeConfiguredServers = allServers.filter((s) => s.streamUrl.trim().length > 0).length;
    return {
      dbTotal,
      catalogTotal: channels.length,
      online,
      offline,
      authLocked,
      websiteOnly,
      missingLogos,
      openReports: openReports.length,
      activeConfiguredServers,
      problemList,
    };
  }, [dbChannels, channels.length, allServers, openReports.length]);

  const resolveCountryCode = useCallback((ch: Channel): string => {
    if (ch.countryCode && ch.countryCode.length === 2) return ch.countryCode.toUpperCase();
    return COUNTRY_CODE_BY_ID[ch.countryId] || '';
  }, []);

  const writeVerifiedServersToChannel = useCallback(
    async (
      channel: Channel,
      resolved: ResolvePlayablePayload,
      existingServers: StreamServer[],
    ): Promise<{ added: number; primaryProtocol: StreamProtocol }> => {
      const verified = (resolved.servers || [])
        .filter((s) => s.streamUrl && safeHttpUrl(s.streamUrl, 1024))
        .sort((a, b) => (b.corsAllowed ? 1 : 0) - (a.corsAllowed ? 1 : 0))
        .slice(0, 5);

      const usedUrls = new Set(
        existingServers
          .filter((s) => s.lastStatus === 'online' && s.isActive && s.streamUrl.trim())
          .map((s) => s.streamUrl.trim()),
      );

      let written = 0;
      let candIdx = 0;
      let primaryProtocol: StreamProtocol = 'HLS';

      for (let slot = 1; slot <= 5 && candIdx < verified.length; slot += 1) {
        const existingSlot = existingServers.find((s) => s.serverSlot === slot);
        // Never overwrite a slot that is currently online & healthy
        if (existingSlot && existingSlot.isActive && existingSlot.lastStatus === 'online' && existingSlot.streamUrl.trim()) {
          continue;
        }

        let picked: typeof verified[number] | null = null;
        let safeUrl = '';
        while (candIdx < verified.length) {
          const cand = verified[candIdx];
          candIdx += 1;
          const u = safeHttpUrl(cand.streamUrl, 1024);
          if (u && !usedUrls.has(u)) {
            picked = cand;
            safeUrl = u;
            break;
          }
        }
        if (!picked || !safeUrl) break;

        const srvId = existingSlot?.id
          ? sanitizeFirestoreId(existingSlot.id, 100)
          : sanitizeFirestoreId(`${channel.id}-s${slot}`, 100);

        const protocol: StreamProtocol =
          picked.protocol === 'MP4' || picked.protocol === 'DASH' ? picked.protocol : 'HLS';
        if (slot === 1 || written === 0) primaryProtocol = protocol;

        const sharedFields: Record<string, unknown> = {
          serverSlot: slot,
          serverName: (picked.serverName || `Backup Server ${slot}`).slice(0, 80),
          streamUrl: safeUrl,
          protocol,
          quality: (picked.quality || 'Auto').slice(0, 32),
          priority: Math.min(10, Math.max(1, slot)),
          isActive: true,
          lastStatus: 'online',
          lastError: '',
          lastCheckedAt: (picked.lastCheckedAt || new Date().toISOString()).slice(0, 64),
          updatedAt: serverTimestamp(),
        };
        if (typeof picked.lastHttpCode === 'number') sharedFields.lastHttpCode = picked.lastHttpCode;
        if (typeof picked.lastLatencyMs === 'number') sharedFields.lastLatencyMs = picked.lastLatencyMs;

        if (existingSlot) {
          await updateDoc(doc(db, 'stream_servers', srvId), sharedFields);
        } else {
          await setDoc(doc(db, 'stream_servers', srvId), {
            id: srvId,
            channelId: channel.id,
            ...sharedFields,
            createdAt: serverTimestamp(),
          });
        }
        usedUrls.add(safeUrl);
        written += 1;
      }

      return { added: written, primaryProtocol };
    },
    [],
  );

  // Repair a single Firestore channel by finding verified live backup servers
  const repairSingleChannel = useCallback(
    async (channel: Channel): Promise<'repaired' | 'website_only' | 'error'> => {
      try {
        const cc = resolveCountryCode(channel);
        const params = new URLSearchParams({ name: channel.name });
        if (cc && cc.length === 2) params.set('country', cc);

        const res = await fetch(`/api/catalog/resolve-playable?${params.toString()}`);
        if (!res.ok) {
          addLog('error', `Resolver HTTP ${res.status}`, channel.name);
          return 'error';
        }
        const resolved = (await res.json()) as ResolvePlayablePayload;
        const logoUpdate = !channel.logoUrl && resolved.logoUrl ? safeHttpUrl(resolved.logoUrl, 512) : '';
        const siteUpdate =
          !channel.officialWebsiteUrl && resolved.officialWebsiteUrl
            ? safeHttpUrl(resolved.officialWebsiteUrl, 512)
            : '';

        if (resolved.playable && resolved.servers && resolved.servers.length > 0) {
          const existing = serversByChannel[channel.id] || [];
          const { added, primaryProtocol } = await writeVerifiedServersToChannel(
            channel,
            resolved,
            existing,
          );
          const corsReady = resolved.servers.some((s) => s.corsAllowed);
          await updateDoc(doc(db, 'channels', channel.id), {
            status: 'online',
            streamFormat: primaryProtocol,
            activeServerCount: Math.max(added, 1),
            ...(logoUpdate ? { logoUrl: logoUpdate } : {}),
            ...(siteUpdate ? { officialWebsiteUrl: siteUpdate } : {}),
            lastError: corsReady ? '' : 'Reachable (best in native/Android player due to CORS)',
            lastCheckedAt: new Date().toISOString(),
            updatedAt: serverTimestamp(),
          });

          // Auto-resolve any open user reports for this channel
          const matchingReports = openReports.filter((r) => r.channelId === channel.id);
          for (const rpt of matchingReports) {
            await updateDoc(doc(db, 'reports', rpt.id), {
              status: 'resolved',
              adminNote: `Auto-repaired with ${added || resolved.servers.length} verified live server(s).`,
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          }

          addLog(
            'repaired',
            `${added || resolved.servers.length}টি যাচাইকৃত লাইভ সার্ভার যুক্ত করে চালু করা হয়েছে${corsReady ? '' : ' (CORS সীমিত)'}`,
            channel.name,
          );
          return 'repaired';
        }

        // Honest Website Only fallback — never invent or keep dead streams
        const reason = (resolved.message || 'No public direct stream available').slice(0, 260);
        const nextStatus = /403|401|auth|drm/i.test(reason) ? 'drm_protected' : 'no_stream';
        await updateDoc(doc(db, 'channels', channel.id), {
          status: nextStatus,
          ...(logoUpdate ? { logoUrl: logoUpdate } : {}),
          ...(siteUpdate ? { officialWebsiteUrl: siteUpdate } : {}),
          lastError: reason,
          lastCheckedAt: new Date().toISOString(),
          updatedAt: serverTimestamp(),
        });
        addLog('offline', `${nextStatus === 'drm_protected' ? 'Authorization Required' : 'Website Only'} — ${reason}`, channel.name);
        return 'website_only';
      } catch (err) {
        addLog('error', err instanceof Error ? err.message : 'Auto-repair failed', channel.name);
        return 'error';
      }
    },
    [addLog, openReports, resolveCountryCode, serversByChannel, writeVerifiedServersToChannel],
  );

  // Full Health Scan + Optional Auto-Repair
  const runFullScanAndRepair = useCallback(
    async (options?: { autoRepair?: boolean; filterCountryId?: string; filterCategoryId?: string; source?: string }) => {
      if (runningTask) return;
      const autoRepair = options?.autoRepair ?? config.autoRepairOnScan;
      abortRef.current = false;
      setRunningTask(autoRepair ? 'Auto-Fix Scan' : 'Health Scan');

      const targets = dbChannels.filter((ch) => {
        if (options?.filterCountryId && ch.countryId !== options.filterCountryId) return false;
        if (options?.filterCategoryId && ch.categoryId !== options.filterCategoryId) return false;
        return true;
      });

      if (targets.length === 0) {
        setRunningTask(null);
        pushMessage(
          'assistant',
          'এই ফিল্টারে Firestore ডাটাবেজে কোনো সংরক্ষিত চ্যানেল পাওয়া যায়নি। চাইলে "নতুন চালু চ্যানেল অটো-এড করো" বাটনে ক্লিক করে যাচাইকৃত চ্যানেল যোগ করতে পারেন।',
        );
        return;
      }

      addLog(
        'info',
        `${options?.source === 'schedule' ? '[Scheduled] ' : ''}${targets.length}টি চ্যানেলের হেলথ স্ক্যান শুরু হয়েছে...`,
      );

      let onlineCount = 0;
      let repairedCount = 0;
      let websiteOnlyCount = 0;
      let failedCount = 0;
      const repairedNames: string[] = [];
      const deadNames: string[] = [];

      for (let i = 0; i < targets.length; i += 1) {
        if (abortRef.current) {
          addLog('info', 'স্ক্যান মাঝপথে থামানো হয়েছে।');
          break;
        }
        const ch = targets[i];
        setProgress({ done: i + 1, total: targets.length, label: ch.name });

        const chServers = (serversByChannel[ch.id] || []).filter((s) => s.streamUrl.trim().length > 0);
        let hasLiveServer = false;
        let lastErr = '';
        let authBlocked = false;

        for (const srv of chServers) {
          const check = await validateStreamViaServer({
            url: srv.streamUrl,
            protocol: srv.protocol,
            userAgent: srv.userAgent,
            referer: srv.referer,
            customHeaders: srv.customHeaders,
          });
          const srvStatus = check.valid
            ? 'online'
            : check.status === 'drm_protected'
              ? 'drm_protected'
              : check.status === 'expired'
                ? 'expired'
                : 'offline';

          const srvUpdate: Record<string, unknown> = {
            lastStatus: srvStatus,
            lastLatencyMs: check.latencyMs,
            lastError: check.valid ? '' : check.message.slice(0, 300),
            lastCheckedAt: check.checkedAt,
            updatedAt: serverTimestamp(),
          };
          if (typeof check.httpStatus === 'number') srvUpdate.lastHttpCode = check.httpStatus;
          await updateDoc(doc(db, 'stream_servers', srv.id), srvUpdate).catch(() => {});

          if (check.valid && srv.isActive) {
            hasLiveServer = true;
          } else if (!check.valid) {
            if (!lastErr) lastErr = check.message;
            if (check.status === 'drm_protected') authBlocked = true;
          }
        }

        if (hasLiveServer) {
          onlineCount += 1;
          await updateDoc(doc(db, 'channels', ch.id), {
            status: 'online',
            lastError: '',
            lastCheckedAt: new Date().toISOString(),
            updatedAt: serverTimestamp(),
          }).catch(() => {});
          continue;
        }

        if (autoRepair) {
          const outcome = await repairSingleChannel(ch);
          if (outcome === 'repaired') {
            repairedCount += 1;
            onlineCount += 1;
            repairedNames.push(ch.name);
          } else if (outcome === 'website_only') {
            websiteOnlyCount += 1;
            if (deadNames.length < 10) deadNames.push(ch.name);
          } else {
            failedCount += 1;
          }
        } else {
          const nextStatus = authBlocked ? 'drm_protected' : chServers.length > 0 ? 'offline' : 'no_stream';
          await updateDoc(doc(db, 'channels', ch.id), {
            status: nextStatus,
            lastError: lastErr.slice(0, 260),
            lastCheckedAt: new Date().toISOString(),
            updatedAt: serverTimestamp(),
          }).catch(() => {});
          if (nextStatus === 'no_stream' || nextStatus === 'drm_protected') websiteOnlyCount += 1;
          else failedCount += 1;
          if (deadNames.length < 10) deadNames.push(`${ch.name} (${formatStatusLabel(nextStatus)})`);
          addLog('offline', lastErr || formatStatusLabel(nextStatus), ch.name);
        }
      }

      await loadOpenReports();
      setConfig((prev) => ({ ...prev, lastRunAt: new Date().toISOString() }));
      setProgress(null);
      setRunningTask(null);

      const summaryLines = [
        `স্ক্যান সম্পন্ন হয়েছে (${targets.length}টি চ্যানেল):`,
        `• চালু ও যাচাইকৃত: ${onlineCount}`,
        ...(autoRepair ? [`• অটো-রিপেয়ার করা হয়েছে: ${repairedCount}`] : []),
        `• Website Only / অথরাইজেশন লকড: ${websiteOnlyCount}`,
        ...(failedCount > 0 ? [`• অফলাইন / এরর: ${failedCount}`] : []),
      ];
      if (repairedNames.length > 0) {
        summaryLines.push(`\nনতুন করে চালু হওয়া চ্যানেল: ${repairedNames.slice(0, 10).join(', ')}${repairedNames.length > 10 ? ' ইত্যাদি' : ''}`);
      }
      if (deadNames.length > 0) {
        summaryLines.push(`\nফ্রি ডিরেক্ট স্ট্রিম পাওয়া যায়নি: ${deadNames.join(', ')}`);
      }
      pushMessage('assistant', summaryLines.join('\n'));
    },
    [
      addLog,
      config.autoRepairOnScan,
      dbChannels,
      loadOpenReports,
      pushMessage,
      repairSingleChannel,
      runningTask,
      serversByChannel,
    ],
  );

  // Auto-discover, verify live, and add NEW playable channels without overwriting existing ones
  const runAutoAddPlayableChannels = useCallback(
    async (presetKey: keyof typeof AUTO_ADD_PRESETS = 'all') => {
      if (runningTask) return;
      const preset = AUTO_ADD_PRESETS[presetKey] || AUTO_ADD_PRESETS.all;
      abortRef.current = false;
      setRunningTask(`Auto-Add: ${preset.label}`);
      addLog('info', `${preset.label} থেকে নতুন চালু চ্যানেল খোঁজা হচ্ছে...`);

      const existingIds = new Set(dbChannels.map((c) => c.id));
      const existingNorms = new Set(
        dbChannels.map((c) => `${c.name.toLowerCase().trim()}_${c.countryId}`),
      );

      try {
        const fetched: DiscoveredChannel[] = [];
        const seen = new Set<string>();
        for (const url of preset.urls) {
          const res = await fetch(url);
          if (!res.ok) continue;
          const payload = (await res.json()) as { channels?: DiscoveredChannel[] };
          for (const ch of payload.channels || []) {
            if ((ch.candidateStreamCount || 0) <= 0) continue;
            const norm = `${ch.name.toLowerCase().trim()}_${ch.countryCode.toUpperCase()}`;
            if (seen.has(norm)) continue;
            seen.add(norm);
            fetched.push(ch);
          }
        }

        const freshCandidates = fetched.filter((ch) => {
          const cid = sanitizeFirestoreId(ch.id || `${ch.name}-${ch.countryCode}`, 80);
          const countryId = COUNTRY_ID_BY_CODE[ch.countryCode.toUpperCase()] || 'other-countries';
          return (
            !existingIds.has(cid) &&
            !existingNorms.has(`${ch.name.toLowerCase().trim()}_${countryId}`)
          );
        });

        const toCheck = freshCandidates.slice(0, preset.maxAdd * 2);
        if (toCheck.length === 0) {
          setRunningTask(null);
          pushMessage(
            'assistant',
            `${preset.label} বিভাগে নতুন কোনো স্ট্রিম-যুক্ত চ্যানেল বাকি নেই—সবগুলো আগেই ডাটাবেজে যুক্ত করা আছে।`,
          );
          return;
        }

        let addedCount = 0;
        const addedNames: string[] = [];

        for (let i = 0; i < toCheck.length && addedCount < preset.maxAdd; i += 1) {
          if (abortRef.current) break;
          const item = toCheck[i];
          setProgress({ done: i + 1, total: toCheck.length, label: `Verifying ${item.name}` });

          const params = new URLSearchParams({ name: item.name });
          if (item.countryCode) params.set('country', item.countryCode.toUpperCase());
          if (item.tvgId) params.set('tvgId', item.tvgId);

          const res = await fetch(`/api/catalog/resolve-playable?${params.toString()}`);
          if (!res.ok) continue;
          const resolved = (await res.json()) as ResolvePlayablePayload;
          const browserServers = (resolved.servers || []).filter((s) => s.corsAllowed);
          if (!resolved.playable || browserServers.length === 0) {
            addLog('skipped', `চালু ব্রাউজার-রেডি স্ট্রিম নেই — স্কিপ করা হয়েছে`, item.name);
            continue;
          }

          const mappedCat = CATEGORY_MAP_FROM_IPTV[item.categoryRaw.toLowerCase()] || {
            id: 'general-entertainment',
            name: 'General Entertainment',
          };
          const countryId = COUNTRY_ID_BY_CODE[item.countryCode.toUpperCase()] || 'other-countries';
          const channelId = sanitizeFirestoreId(item.id || slugifyId(`${item.name}-${item.countryCode}`), 80);
          const primary = browserServers[0];
          const primaryProtocol: StreamProtocol =
            primary.protocol === 'MP4' || primary.protocol === 'DASH' ? primary.protocol : 'HLS';

          await setDoc(doc(db, 'channels', channelId), {
            id: channelId,
            name: item.name.slice(0, 120),
            logoUrl: safeHttpUrl(item.logoUrl || resolved.logoUrl, 512),
            countryId,
            countryName: (item.countryName || 'International').slice(0, 80),
            language: (item.language || 'International').slice(0, 60),
            categoryId: mappedCat.id,
            categoryName: mappedCat.name,
            broadcaster: (item.broadcaster || item.name).slice(0, 120),
            description: `${item.countryName} ${mappedCat.name} channel — automatically verified & added by SSM TV Assistant.`,
            officialWebsiteUrl: safeHttpUrl(item.officialWebsiteUrl || resolved.officialWebsiteUrl, 512),
            streamFormat: primaryProtocol,
            status: 'online',
            isActive: true,
            isFeatured: addedCount < 3,
            sortOrder: 80 + addedCount,
            activeServerCount: Math.min(browserServers.length, 5),
            lastCheckedAt: new Date().toISOString(),
            lastError: '',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          const slotLimit = Math.min(browserServers.length, 5);
          for (let sIdx = 0; sIdx < slotLimit; sIdx += 1) {
            const srv = browserServers[sIdx];
            const slot = sIdx + 1;
            const srvId = sanitizeFirestoreId(`${channelId}-s${slot}`, 100);
            const srvPayload: Record<string, unknown> = {
              id: srvId,
              channelId,
              serverSlot: slot,
              serverName: `Server ${slot}`,
              streamUrl: safeHttpUrl(srv.streamUrl, 1024),
              protocol: srv.protocol === 'MP4' || srv.protocol === 'DASH' ? srv.protocol : 'HLS',
              quality: (srv.quality || 'Auto').slice(0, 32),
              priority: slot,
              isActive: true,
              lastStatus: 'online',
              lastError: '',
              lastCheckedAt: (srv.lastCheckedAt || new Date().toISOString()).slice(0, 64),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            };
            if (typeof srv.lastHttpCode === 'number') srvPayload.lastHttpCode = srv.lastHttpCode;
            if (typeof srv.lastLatencyMs === 'number') srvPayload.lastLatencyMs = srv.lastLatencyMs;
            await setDoc(doc(db, 'stream_servers', srvId), srvPayload);
          }

          addedCount += 1;
          addedNames.push(`${item.name} (${item.countryCode})`);
          addLog('added', `${slotLimit}টি লাইভ সার্ভারসহ ডাটাবেজে যুক্ত করা হয়েছে`, item.name);
        }

        setProgress(null);
        setRunningTask(null);
        if (addedCount > 0) {
          pushMessage(
            'assistant',
            `${preset.label} থেকে ${addedCount}টি নতুন যাচাইকৃত ও চালু চ্যানেল অটোমেটিক যুক্ত করা হয়েছে:\n• ${addedNames.join('\n• ')}`,
          );
        } else {
          pushMessage(
            'assistant',
            `${preset.label} থেকে চেক করা ${toCheck.length}টি চ্যানেলের কোনোটিই এই মুহূর্তে CORS-রেডি লাইভ ব্রাউজার প্লেব্যাক পাস করেনি। ভুয়া লিংক যোগ করা হয়নি।`,
          );
        }
      } catch (err) {
        setProgress(null);
        setRunningTask(null);
        const msg = err instanceof Error ? err.message : 'Auto-add failed.';
        addLog('error', msg);
        pushMessage('assistant', `নতুন চ্যানেল খোঁজার সময় সমস্যা হয়েছে: ${msg}`);
      }
    },
    [addLog, dbChannels, pushMessage, runningTask],
  );

  // Sync missing logos & broadcaster websites on existing Firestore channels
  const runLogoSync = useCallback(async () => {
    if (runningTask) return;
    const missing = dbChannels.filter((c) => !c.logoUrl?.trim() || !c.officialWebsiteUrl?.trim());
    if (missing.length === 0) {
      pushMessage('assistant', 'সবগুলো সংরক্ষিত চ্যানেলেই লোগো এবং অফিসিয়াল ওয়েবসাইট ইতিমধ্যে যুক্ত আছে।');
      return;
    }

    abortRef.current = false;
    setRunningTask('Logo & Metadata Sync');
    let updated = 0;

    for (let i = 0; i < missing.length; i += 1) {
      if (abortRef.current) break;
      const ch = missing[i];
      setProgress({ done: i + 1, total: missing.length, label: ch.name });
      try {
        const cc = resolveCountryCode(ch);
        const params = new URLSearchParams({ name: ch.name });
        if (cc && cc.length === 2) params.set('country', cc);
        const res = await fetch(`/api/catalog/channel-streams?${params.toString()}`);
        if (!res.ok) continue;
        const data = (await res.json()) as { logoUrl?: string; officialWebsiteUrl?: string };
        const patch: Record<string, unknown> = {};
        if (!ch.logoUrl?.trim() && data.logoUrl) {
          const safe = safeHttpUrl(data.logoUrl, 512);
          if (safe) patch.logoUrl = safe;
        }
        if (!ch.officialWebsiteUrl?.trim() && data.officialWebsiteUrl) {
          const safe = safeHttpUrl(data.officialWebsiteUrl, 512);
          if (safe) patch.officialWebsiteUrl = safe;
        }
        if (Object.keys(patch).length > 0) {
          await updateDoc(doc(db, 'channels', ch.id), {
            ...patch,
            updatedAt: serverTimestamp(),
          });
          updated += 1;
          addLog('repaired', 'মিসিং লোগো/ওয়েবসাইট আপডেট করা হয়েছে', ch.name);
        }
      } catch {
        // skip transient lookup error
      }
    }

    setProgress(null);
    setRunningTask(null);
    pushMessage(
      'assistant',
      `মেটাডেটা সিঙ্ক সম্পন্ন হয়েছে: ${missing.length}টি চ্যানেল চেক করে ${updated}টিতে মিসিং লোগো বা অফিসিয়াল ওয়েবসাইট যোগ করা হয়েছে।`,
    );
  }, [addLog, dbChannels, pushMessage, resolveCountryCode, runningTask]);

  // Smart repair for all channels mentioned in open user reports
  const runFixReportedChannels = useCallback(async () => {
    if (runningTask) return;
    const reports = await loadOpenReports();
    if (reports.length === 0) {
      pushMessage('assistant', 'এই মুহূর্তে কোনো অমীমাংসিত ইউজার রিপোর্ট নেই!');
      return;
    }
    abortRef.current = false;
    setRunningTask('Fix Open Reports');
    const uniqueIds = Array.from(new Set(reports.map((r) => r.channelId)));
    let repaired = 0;

    for (let i = 0; i < uniqueIds.length; i += 1) {
      if (abortRef.current) break;
      const ch = dbChannels.find((c) => c.id === uniqueIds[i]);
      if (!ch) continue;
      setProgress({ done: i + 1, total: uniqueIds.length, label: ch.name });
      const res = await repairSingleChannel(ch);
      if (res === 'repaired') repaired += 1;
    }

    await loadOpenReports();
    setProgress(null);
    setRunningTask(null);
    pushMessage(
      'assistant',
      `${uniqueIds.length}টি রিপোর্ট করা চ্যানেল পরীক্ষা করা হয়েছে। ${repaired}টি চ্যানেল নতুন যাচাইকৃত সার্ভারসহ চালু করে রিপোর্ট সমাধান করা হয়েছে।`,
    );
  }, [dbChannels, loadOpenReports, pushMessage, repairSingleChannel, runningTask]);

  // Background auto-monitor scheduler while admin panel stays open
  useEffect(() => {
    if (!config.enabled || runningTask) return;
    const ms = config.intervalMinutes * 60 * 1000;
    const timer = window.setInterval(() => {
      void runFullScanAndRepair({ autoRepair: config.autoRepairOnScan, source: 'schedule' });
    }, ms);
    return () => window.clearInterval(timer);
  }, [config.enabled, config.intervalMinutes, config.autoRepairOnScan, runFullScanAndRepair, runningTask]);

  const fetchServerMonitorStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/monitor/status');
      if (!res.ok) return;
      const data = (await res.json()) as ServerMonitorStatus;
      setServerMonitor(data);
    } catch {
      // ignore transient poll error
    }
  }, []);

  // Automatically sync Firestore channels to the 24/7 backend server monitor
  useEffect(() => {
    const activeChannels = dbChannels.filter((c) => c.isActive !== false);
    if (activeChannels.length === 0) return;

    const payloadChannels = activeChannels.slice(0, 160).map((ch) => ({
      id: ch.id,
      name: ch.name,
      countryCode: resolveCountryCode(ch),
      categoryId: ch.categoryId,
      servers: (serversByChannel[ch.id] || [])
        .filter((s) => s.isActive && /^https?:\/\//i.test(s.streamUrl.trim()))
        .slice(0, 5)
        .map((s) => ({
          id: s.id,
          serverSlot: s.serverSlot,
          serverName: s.serverName,
          streamUrl: s.streamUrl.trim(),
          protocol: s.protocol,
          ...(s.referer ? { referer: s.referer } : {}),
        })),
    }));

    const sig = JSON.stringify(
      payloadChannels.map((c) => `${c.id}:${c.servers.map((s) => s.streamUrl).join(',')}`),
    );
    if (sig === lastMonitorSyncSigRef.current) return;
    lastMonitorSyncSigRef.current = sig;

    void fetch('/api/admin/monitor/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channels: payloadChannels }),
    })
      .then(() => fetchServerMonitorStatus())
      .catch(() => {});
  }, [dbChannels, serversByChannel, resolveCountryCode, fetchServerMonitorStatus]);

  // Poll backend monitor status (faster while a scan is actively running)
  useEffect(() => {
    void fetchServerMonitorStatus();
    const intervalMs = serverMonitor?.running ? 4000 : 15000;
    const t = window.setInterval(() => {
      void fetchServerMonitorStatus();
    }, intervalMs);
    return () => window.clearInterval(t);
  }, [fetchServerMonitorStatus, serverMonitor?.running]);

  const updateServerMonitorConfig = useCallback(
    async (patch: { enabled?: boolean; intervalMinutes?: 5 | 10 | 15 | 30 | 60 }) => {
      setMonitorBusy(true);
      try {
        await fetch('/api/admin/monitor/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        await fetchServerMonitorStatus();
      } finally {
        setMonitorBusy(false);
      }
    },
    [fetchServerMonitorStatus],
  );

  const handleRunServerMonitorNow = useCallback(async () => {
    setMonitorBusy(true);
    try {
      await fetch('/api/admin/monitor/run-now', { method: 'POST' });
      await fetchServerMonitorStatus();
    } finally {
      setMonitorBusy(false);
    }
  }, [fetchServerMonitorStatus]);

  const handleApplyMonitorBackup = useCallback(
    async (report: ServerMonitorReport) => {
      const targetChannel = dbChannels.find((c) => c.id === report.channelId);
      if (!targetChannel || report.backupServers.length === 0) return;
      setApplyingBackupId(report.channelId);
      try {
        const existingSrvs = serversByChannel[targetChannel.id] || [];
        const { added, primaryProtocol } = await writeVerifiedServersToChannel(
          targetChannel,
          {
            found: true,
            playable: true,
            servers: report.backupServers,
          },
          existingSrvs,
        );
        if (added > 0) {
          await updateDoc(doc(db, 'channels', targetChannel.id), {
            status: 'online',
            streamFormat: primaryProtocol,
            lastError: '',
            lastCheckedAt: new Date().toISOString(),
            updatedAt: serverTimestamp(),
          });
          addLog('repaired', `Applied ${added} verified backup server(s) from 24/7 Server Monitor.`, targetChannel.name);
          pushMessage(
            'assistant',
            `${targetChannel.name}-এ ${added}টি যাচাইকৃত ব্যাকআপ সার্ভার সেভ করা হয়েছে। এখন সব দর্শক সরাসরি এটি প্লে করতে পারবেন।`,
          );
        }
      } catch (err) {
        addLog('error', err instanceof Error ? err.message : 'Failed to apply backup server.', targetChannel.name);
      } finally {
        setApplyingBackupId(null);
      }
    },
    [addLog, dbChannels, pushMessage, serversByChannel, writeVerifiedServersToChannel],
  );

  const handleApplyAllMonitorBackups = useCallback(async () => {
    const candidates = (serverMonitor?.reports || []).filter((r) => r.backupServers.length > 0);
    if (candidates.length === 0) return;
    setApplyingAllBackups(true);
    let appliedCount = 0;
    try {
      for (const report of candidates) {
        await handleApplyMonitorBackup(report);
        appliedCount += 1;
      }
      if (appliedCount > 0) {
        pushMessage('assistant', `মোট ${appliedCount}টি চ্যানেলের যাচাইকৃত ব্যাকআপ সার্ভার Firestore-এ আপডেট করা হয়েছে।`);
      }
    } finally {
      setApplyingAllBackups(false);
    }
  }, [handleApplyMonitorBackup, pushMessage, serverMonitor?.reports]);

  // Natural Bengali / English command handler grounded in real app state & actions
  const handleCommandSubmit = async (rawText?: string) => {
    const text = (rawText ?? commandInput).trim();
    if (!text) return;
    setCommandInput('');
    pushMessage('admin', text);

    const q = text.toLowerCase();

    if (/auto[\s-]?fix|অটো[\s-]?ফিক্স|সব ঠিক|ঠিক কর|মেরামত|repair all|fix all/.test(q)) {
      if (/বাংলাদেশ|bd|bangladesh/.test(q)) {
        pushMessage('assistant', 'বাংলাদেশের সব সংরক্ষিত চ্যানেল চেক ও অটো-রিপেয়ার শুরু করছি...');
        await runFullScanAndRepair({ autoRepair: true, filterCountryId: 'bangladesh' });
      } else if (/ভারত|ইন্ডি|india|bangla/.test(q)) {
        pushMessage('assistant', 'ভারত ও বাংলা চ্যানেলগুলো চেক ও অটো-রিপেয়ার শুরু করছি...');
        await runFullScanAndRepair({ autoRepair: true, filterCountryId: 'india' });
      } else if (/খেলা|স্পোর্টস|sport|cricket|football/.test(q)) {
        pushMessage('assistant', 'স্পোর্টস চ্যানেলগুলো চেক ও অটো-রিপেয়ার শুরু করছি...');
        await runFullScanAndRepair({ autoRepair: true, filterCategoryId: 'sports' });
      } else {
        pushMessage('assistant', 'সবগুলো চ্যানেল চেক করে বন্ধ সার্ভার অটো-রিপেয়ার শুরু করছি...');
        await runFullScanAndRepair({ autoRepair: true });
      }
      return;
    }

    if (/add|যোগ|এড|যুক্ত/.test(q)) {
      if (/কার্টুন|বাচ্চা|kids|cartoon|anime/.test(q)) {
        pushMessage('assistant', 'নতুন চালু Kids & Cartoons চ্যানেল খুঁজে যাচাই করে যোগ করছি...');
        await runAutoAddPlayableChannels('kids');
      } else if (/ডিসকভারি|অ্যানিম্যাল|প্রাণী|discovery|animal|doc/.test(q)) {
        pushMessage('assistant', 'নতুন চালু Discovery, Animal ও Documentary চ্যানেল খুঁজে যোগ করছি...');
        await runAutoAddPlayableChannels('discovery');
      } else if (/বাংলাদেশ|bd|bangladesh/.test(q)) {
        pushMessage('assistant', 'বাংলাদেশের নতুন চালু চ্যানেল খুঁজে যাচাই করে যোগ করছি...');
        await runAutoAddPlayableChannels('bangladesh');
      } else if (/ভারত|ইন্ডি|india|bangla/.test(q)) {
        pushMessage('assistant', 'ভারত ও বাংলা নতুন চালু চ্যানেল খুঁজে যোগ করছি...');
        await runAutoAddPlayableChannels('india');
      } else if (/খেলা|স্পোর্টস|sport|cricket/.test(q)) {
        pushMessage('assistant', 'নতুন চালু স্পোর্টস চ্যানেল খুঁজে যোগ করছি...');
        await runAutoAddPlayableChannels('sports');
      } else {
        pushMessage('assistant', 'গ্লোবাল প্রায়োরিটি তালিকা থেকে নতুন চালু চ্যানেল খুঁজে যোগ করছি...');
        await runAutoAddPlayableChannels('all');
      }
      return;
    }

    if (/রিপোর্ট|report/.test(q)) {
      await runFixReportedChannels();
      return;
    }

    if (/লোগো|logo|metadata|মেটা/.test(q)) {
      await runLogoSync();
      return;
    }

    if (/রিফ্রেশ|refresh|sync|সিঙ্ক/.test(q)) {
      pushMessage('assistant', 'গ্লোবাল ক্যাটালগ রিফ্রেশ করছি...');
      const res = await refreshDiscovery(true);
      pushMessage(
        'assistant',
        res
          ? `ক্যাটালগ রিফ্রেশ সম্পন্ন হয়েছে: ${res.totalChannels.toLocaleString()}টি চ্যানেল ও ${res.totalStreamsIndexed.toLocaleString()}টি স্ট্রিম ইনডেক্স আপডেট হয়েছে।`
          : 'ক্যাটালগ রিফ্রেশ করতে পারা যায়নি, অনুগ্রহ করে পরে আবার চেষ্টা করুন।',
      );
      return;
    }

    if (/বন্ধ|অফলাইন|offline|problem|সমস্যা|broken|dead/.test(q)) {
      const offline = dbChannels.filter((c) => c.status === 'offline' || c.status === 'error');
      const auth = dbChannels.filter((c) => c.status === 'drm_protected');
      const noStream = dbChannels.filter((c) => c.status === 'no_stream');
      const lines = [
        `বর্তমান সমস্যার তালিকা (মোট ${dbChannels.length}টি সংরক্ষিত চ্যানেলের মধ্যে):`,
        `• অফলাইন / এরর: ${offline.length}${offline.length ? ` — ${offline.slice(0, 10).map((c) => c.name).join(', ')}` : ''}`,
        `• Authorization / DRM লকড: ${auth.length}${auth.length ? ` — ${auth.slice(0, 8).map((c) => c.name).join(', ')}` : ''}`,
        `• Website Only (ফ্রি ডিরেক্ট স্ট্রিম নেই): ${noStream.length}`,
        `• অমীমাংসিত ইউজার রিপোর্ট: ${openReports.length}`,
        `\nটিপস: "অটো-ফিক্স চালাও" লিখলে বা বাটনে ক্লিক করলে আমি সব বন্ধ চ্যানেলের জন্য নতুন লাইভ ব্যাকআপ খুঁজে দেব।`,
      ];
      pushMessage('assistant', lines.join('\n'));
      return;
    }

    if (/স্ট্যাটাস|status|health|হেলথ|খবর|overview/.test(q)) {
      pushMessage(
        'assistant',
        [
          `SSM TV লাইভ হেলথ রিপোর্ট:`,
          `• Firestore সংরক্ষিত চ্যানেল: ${healthStats.dbTotal}`,
          `• Online & Verified: ${healthStats.online}`,
          `• Offline / Error: ${healthStats.offline}`,
          `• Website Only: ${healthStats.websiteOnly}`,
          `• Auth / DRM লকড: ${healthStats.authLocked}`,
          `• মিসিং লোগো: ${healthStats.missingLogos}`,
          `• ওপেন রিপোর্ট: ${healthStats.openReports}`,
          `• গ্লোবাল ক্যাটালগ ইনডেক্স: ${totalGlobalCatalogCount.toLocaleString()} চ্যানেল / ${totalStreamsIndexed.toLocaleString()} স্ট্রিম`,
          `• অটো-মনিটর: ${config.enabled ? `চালু (প্রতি ${config.intervalMinutes} মিনিটে)` : 'বন্ধ'}`,
        ].join('\n'),
      );
      return;
    }

    pushMessage(
      'assistant',
      'আমি আপনার নির্দেশটি বুঝতে পেরেছি। দ্রুত কাজ করতে নিচের উদাহরণগুলোর যেকোনো একটি লিখতে পারেন:\n• "কোন চ্যানেল বন্ধ আছে?"\n• "অটো-ফিক্স চালাও"\n• "বাংলাদেশের চ্যানেল অটো-ফিক্স করো"\n• "কার্টুন চ্যানেল যোগ করো"\n• "ডিসকভারি ও অ্যানিম্যাল চ্যানেল যোগ করো"\n• "স্পোর্টস চ্যানেল যোগ করো"\n• "ওপেন রিপোর্ট সমাধান করো"\n• "লোগো আপডেট করো"',
    );
  };

  const levelStyles: Record<AssistantLogEntry['level'], string> = {
    info: 'text-sky-300 border-sky-500/25 bg-sky-500/10',
    repaired: 'text-emerald-300 border-emerald-500/25 bg-emerald-500/10',
    added: 'text-cyan-300 border-cyan-500/25 bg-cyan-500/10',
    offline: 'text-amber-300 border-amber-500/25 bg-amber-500/10',
    skipped: 'text-slate-400 border-slate-500/25 bg-slate-500/10',
    error: 'text-rose-300 border-rose-500/25 bg-rose-500/10',
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white flex items-center gap-2.5">
            <Bot className="w-7 h-7 text-cyan-400" />
            Monitor &amp; Repair Assistant
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Automated channel health monitoring, verified backup server repair, new playable channel discovery, and logo sync.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {runningTask ? (
            <button
              onClick={() => {
                abortRef.current = true;
              }}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-rose-500/20 border border-rose-500/40 text-rose-200 font-semibold text-sm cursor-pointer"
            >
              <Square className="w-4 h-4" />
              Stop ({runningTask})
            </button>
          ) : (
            <>
              <button
                onClick={() => void runFullScanAndRepair({ autoRepair: true })}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#040711] font-semibold text-sm cursor-pointer"
              >
                <Wrench className="w-4 h-4" />
                Auto-Fix All
              </button>
              <button
                onClick={() => void runAutoAddPlayableChannels('all')}
                className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg bg-[#0d1730] border border-emerald-500/35 hover:bg-[#10263b] text-emerald-200 font-medium text-sm cursor-pointer"
              >
                <PlusCircle className="w-4 h-4" />
                Auto-Add Channels
              </button>
              <button
                onClick={() => void refreshDiscovery(true)}
                disabled={discoveryLoading}
                className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg bg-[#0d1730] border border-[#1a2b52] hover:border-cyan-500/40 text-slate-200 font-medium text-sm cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-4 h-4 ${discoveryLoading ? 'animate-spin text-cyan-400' : 'text-cyan-400'}`} />
                Refresh Catalog
              </button>
            </>
          )}
        </div>
      </div>

      {/* Live Progress Bar */}
      {progress && (
        <div className="rounded-xl bg-[#091836] border border-cyan-500/35 p-4 space-y-2">
          <div className="flex items-center justify-between text-xs sm:text-sm">
            <span className="text-cyan-200 font-medium flex items-center gap-2 truncate">
              <Loader2 className="w-4 h-4 animate-spin text-cyan-400 shrink-0" />
              {runningTask}: {progress.label}
            </span>
            <span className="font-mono text-slate-300 tabular-nums shrink-0 ml-3">
              {progress.done}/{progress.total}
            </span>
          </div>
          <div className="h-2 rounded-full bg-[#060b18] overflow-hidden">
            <div
              className="h-full bg-cyan-400 transition-all duration-300"
              style={{ width: `${Math.min(100, Math.round((progress.done / Math.max(1, progress.total)) * 100))}%` }}
            />
          </div>
        </div>
      )}

      {/* Health KPI Row */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5">
        <div className="bg-[#081022] border border-[#162344] rounded-xl p-4">
          <p className="text-xs text-slate-400">Saved Channels</p>
          <p className="font-display text-2xl font-bold text-white tabular-nums mt-1">{healthStats.dbTotal}</p>
        </div>
        <div className="bg-[#081022] border border-[#162344] rounded-xl p-4">
          <p className="text-xs text-slate-400">Online &amp; Verified</p>
          <p className="font-display text-2xl font-bold text-emerald-400 tabular-nums mt-1">{healthStats.online}</p>
        </div>
        <div className="bg-[#081022] border border-[#162344] rounded-xl p-4">
          <p className="text-xs text-slate-400">Offline / Error</p>
          <p className="font-display text-2xl font-bold text-rose-400 tabular-nums mt-1">{healthStats.offline}</p>
        </div>
        <div className="bg-[#081022] border border-[#162344] rounded-xl p-4">
          <p className="text-xs text-slate-400">Website Only</p>
          <p className="font-display text-2xl font-bold text-slate-200 tabular-nums mt-1">{healthStats.websiteOnly}</p>
        </div>
        <div className="bg-[#081022] border border-[#162344] rounded-xl p-4">
          <p className="text-xs text-slate-400">Missing Logos</p>
          <p className="font-display text-2xl font-bold text-sky-300 tabular-nums mt-1">{healthStats.missingLogos}</p>
        </div>
        <div className="bg-[#081022] border border-[#162344] rounded-xl p-4">
          <p className="text-xs text-slate-400">Open Reports</p>
          <p className="font-display text-2xl font-bold text-amber-300 tabular-nums mt-1">{healthStats.openReports}</p>
        </div>
      </div>

      {/* Auto-Monitor Scheduler Bar */}
      <div className="rounded-2xl bg-[#081022] border border-[#162344] p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-display font-semibold text-white flex items-center gap-2 text-sm sm:text-base">
            <Clock className="w-4 h-4 text-cyan-400" />
            Scheduled Auto-Monitor (Active While Admin Console Is Open)
          </h2>
          <p className="text-xs text-slate-400">
            Last scan: <span className="font-mono text-slate-200">{formatTime(config.lastRunAt)}</span> · Checks configured streams and optionally auto-repairs dead channels with verified backups.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={config.autoRepairOnScan}
              onChange={(e) => setConfig((prev) => ({ ...prev, autoRepairOnScan: e.target.checked }))}
              className="accent-cyan-400"
            />
            Auto-Repair on Scan
          </label>

          <select
            value={config.intervalMinutes}
            onChange={(e) =>
              setConfig((prev) => ({
                ...prev,
                intervalMinutes: Number(e.target.value) as 15 | 30 | 60,
              }))
            }
            aria-label="Monitor interval"
            className="px-3 py-2 rounded-lg bg-[#0d1730] border border-[#1a2b52] text-xs text-slate-200"
          >
            <option value={15}>Every 15 min</option>
            <option value={30}>Every 30 min</option>
            <option value={60}>Every 60 min</option>
          </select>

          <button
            onClick={() => setConfig((prev) => ({ ...prev, enabled: !prev.enabled }))}
            className={`px-4 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
              config.enabled
                ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                : 'bg-[#0d1730] border-[#1a2b52] text-slate-300 hover:border-cyan-500/40'
            }`}
          >
            {config.enabled ? 'Auto-Monitor ON' : 'Auto-Monitor OFF'}
          </button>
        </div>
      </div>

      {/* 24/7 Backend Server Auto-Monitor & Auto-Healing Guardian */}
      <div className="rounded-2xl bg-[#07152e] border border-emerald-500/35 p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <h2 className="font-display text-base sm:text-lg font-bold text-white flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-400" />
              Autonomous Server Monitor &amp; Backup Guardian
              {serverMonitor?.running && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-200 text-[10px] font-semibold">
                  <Loader2 className="w-3 h-3 animate-spin" /> Scanning...
                </span>
              )}
            </h2>
            <p className="text-xs text-slate-300">
              Runs continuously on the backend server (even when this tab is closed). Automatically checks streams, feeds live health status to ALL public viewers so dead links are skipped immediately, and finds verified replacement backups.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              value={serverMonitor?.intervalMinutes || 10}
              onChange={(e) =>
                void updateServerMonitorConfig({
                  intervalMinutes: Number(e.target.value) as 5 | 10 | 15 | 30 | 60,
                })
              }
              aria-label="Server monitor interval"
              className="px-3 py-2 rounded-lg bg-[#0d1730] border border-[#1a2b52] text-xs text-slate-200"
            >
              <option value={5}>Every 5 min</option>
              <option value={10}>Every 10 min</option>
              <option value={15}>Every 15 min</option>
              <option value={30}>Every 30 min</option>
              <option value={60}>Every 60 min</option>
            </select>
            <button
              onClick={() =>
                void updateServerMonitorConfig({ enabled: !(serverMonitor?.enabled ?? true) })
              }
              disabled={monitorBusy}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer disabled:opacity-60 ${
                serverMonitor?.enabled
                  ? 'bg-emerald-500/20 border-emerald-500/45 text-emerald-300'
                  : 'bg-[#0d1730] border-[#1a2b52] text-slate-300 hover:border-emerald-500/40'
              }`}
            >
              {serverMonitor?.enabled ? 'Server Monitor ON' : 'Server Monitor OFF'}
            </button>
            <button
              onClick={() => void handleRunServerMonitorNow()}
              disabled={monitorBusy || Boolean(serverMonitor?.running)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-[#040711] text-xs font-semibold cursor-pointer"
            >
              {serverMonitor?.running ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              Scan &amp; Find Backups
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
          <div className="rounded-xl bg-[#081022] border border-[#162344] p-3">
            <p className="text-slate-400 text-[11px]">Monitored</p>
            <p className="font-display text-lg font-bold text-white tabular-nums">{serverMonitor?.monitoredCount ?? 0}</p>
          </div>
          <div className="rounded-xl bg-[#081022] border border-[#162344] p-3">
            <p className="text-slate-400 text-[11px]">Online</p>
            <p className="font-display text-lg font-bold text-emerald-400 tabular-nums">{serverMonitor?.stats.online ?? 0}</p>
          </div>
          <div className="rounded-xl bg-[#081022] border border-[#162344] p-3">
            <p className="text-slate-400 text-[11px]">Offline / Blocked</p>
            <p className="font-display text-lg font-bold text-rose-400 tabular-nums">{serverMonitor?.stats.offline ?? 0}</p>
          </div>
          <div className="rounded-xl bg-[#081022] border border-[#162344] p-3">
            <p className="text-slate-400 text-[11px]">Backups Ready</p>
            <p className="font-display text-lg font-bold text-cyan-300 tabular-nums">{serverMonitor?.stats.backupReady ?? 0}</p>
          </div>
          <div className="rounded-xl bg-[#081022] border border-[#162344] p-3 col-span-2 sm:col-span-1">
            <p className="text-slate-400 text-[11px]">Last / Next Scan</p>
            <p className="font-mono text-[11px] text-slate-200 mt-1">
              {formatTime(serverMonitor?.lastRunAt || null)}
              <span className="text-slate-500"> → </span>
              {formatTime(serverMonitor?.nextRunAt || null)}
            </p>
          </div>
        </div>

        {(serverMonitor?.reports || []).filter((r) => r.status !== 'online').length > 0 && (
          <div className="space-y-2.5 pt-2 border-t border-[#162b4d]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-amber-200 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5" />
                Problem Channels &amp; Verified Backup Repairs
              </p>
              {(serverMonitor?.stats.backupReady ?? 0) > 0 && (
                <button
                  onClick={() => void handleApplyAllMonitorBackups()}
                  disabled={applyingAllBackups}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-[#040711] text-[11px] font-semibold cursor-pointer"
                >
                  {applyingAllBackups ? <Loader2 className="w-3 h-3 animate-spin" /> : <Wrench className="w-3 h-3" />}
                  Apply All Verified Backups ({serverMonitor?.stats.backupReady})
                </button>
              )}
            </div>
            <div className="max-h-60 overflow-y-auto divide-y divide-[#132242] rounded-xl bg-[#081022] border border-[#162344]">
              {(serverMonitor?.reports || [])
                .filter((r) => r.status !== 'online')
                .slice(0, 20)
                .map((rep) => (
                  <div key={rep.channelId} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-white truncate">{rep.name}</span>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                          {rep.countryCode || 'INT'}
                        </span>
                        <span
                          className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                            rep.backupServers.length > 0
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : rep.status === 'rate_limited'
                                ? 'bg-amber-500/20 text-amber-300'
                                : 'bg-rose-500/20 text-rose-300'
                          }`}
                        >
                          {rep.backupServers.length > 0
                            ? `${rep.backupServers.length} Verified Backup(s)`
                            : rep.status === 'rate_limited'
                              ? 'Rate Limited (429)'
                              : rep.status === 'drm_protected'
                                ? 'Auth / DRM'
                                : rep.status === 'no_stream'
                                  ? 'Missing URL'
                                  : 'Offline'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                        {rep.backupServers.length > 0
                          ? `Fastest backup: ${rep.backupServers[0].lastLatencyMs} ms${rep.backupServers[0].corsAllowed ? ' · Direct HTTPS' : ' · Fast Relay'}`
                          : rep.errorMessage}
                      </p>
                    </div>
                    {rep.backupServers.length > 0 && (
                      <button
                        onClick={() => void handleApplyMonitorBackup(rep)}
                        disabled={applyingBackupId === rep.channelId || applyingAllBackups}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-[11px] font-semibold shrink-0 cursor-pointer disabled:opacity-60"
                      >
                        {applyingBackupId === rep.channelId ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <CheckCircle2 className="w-3 h-3" />
                        )}
                        Apply Backup
                      </button>
                    )}
                  </div>
                ))}
            </div>
          </div>
        )}
      </div>

      {/* AI Smart Channel Discovery & Approval Queue */}
      <div className="rounded-2xl bg-[#08132b] border border-cyan-500/35 p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-cyan-400" />
              AI Channel Discovery &amp; Approval Queue ({pendingQueue.length} Pending)
            </h2>
            <p className="text-xs text-slate-300 mt-0.5">
              Finds missing popular broadcasters, verifies live public stream URLs, labels broadcasters without feeds as <em>Missing URL</em> (never invents fake links), and waits for your approval before publishing.
            </p>
          </div>
          {pendingQueue.length > 0 && (
            <button
              onClick={() => setPendingQueue([])}
              className="text-xs text-slate-400 hover:text-rose-300 cursor-pointer self-start lg:self-auto"
            >
              Clear Queue
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
          <select
            value={discoverRegion}
            onChange={(e) => setDiscoverRegion(e.target.value)}
            aria-label="Target country or region"
            className="lg:col-span-3 px-3 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-xs text-white"
          >
            <option value="bangladesh">🇧🇩 Bangladesh</option>
            <option value="india">🇮🇳 India</option>
            <option value="kolkata">🇮🇳 Kolkata (Bengali)</option>
            <option value="pakistan">🇵🇰 Pakistan</option>
            <option value="sri-lanka">🇱🇰 Sri Lanka</option>
            <option value="australia">🇦🇺 Australia</option>
            <option value="south-africa">🇿🇦 South Africa</option>
            <option value="england">🇬🇧 England / UK</option>
            <option value="new-zealand">🇳🇿 New Zealand</option>
            <option value="west-indies">🏏 West Indies</option>
            <option value="international">🌐 International</option>
            <option value="all">🌍 All Target Regions</option>
          </select>

          <select
            value={discoverCategory}
            onChange={(e) => setDiscoverCategory(e.target.value)}
            aria-label="Target category"
            className="lg:col-span-3 px-3 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-xs text-white"
          >
            <option value="all">All Categories</option>
            <option value="sports">Sports</option>
            <option value="news">News</option>
            <option value="movies">Movies</option>
            <option value="kids">Cartoon &amp; Kids</option>
            <option value="entertainment">Entertainment</option>
          </select>

          <input
            type="text"
            value={discoverQuery}
            onChange={(e) => setDiscoverQuery(e.target.value)}
            placeholder="Optional keyword (e.g. cricket, news, bangla)..."
            className="lg:col-span-4 px-3 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-xs text-white placeholder:text-slate-500"
          />

          <button
            onClick={() => void runSmartAiDiscovery()}
            disabled={discovering || Boolean(runningTask)}
            className="lg:col-span-2 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-[#040711] text-xs font-bold cursor-pointer whitespace-nowrap"
          >
            {discovering ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            {discovering ? 'Scanning...' : 'Discover'}
          </button>
        </div>

        {pendingQueue.length > 0 && (
          <div className="overflow-x-auto rounded-xl border border-[#162344] bg-[#060c1d]">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#14203d] text-slate-400">
                  <th className="py-2.5 px-4 font-medium">Channel</th>
                  <th className="py-2.5 px-3 font-medium">Country / Category</th>
                  <th className="py-2.5 px-3 font-medium">URL Verification</th>
                  <th className="py-2.5 px-3 font-medium">Latency</th>
                  <th className="py-2.5 px-4 font-medium text-right">Approval</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#121f3d]">
                {pendingQueue.map((cand) => (
                  <tr key={cand.id} className="hover:bg-[#0b152c]">
                    <td className="py-2.5 px-4 font-medium text-white">
                      {cand.name}
                      <span className="block text-[10px] text-slate-400 font-normal">
                        {cand.language} · {cand.source === 'ai-metadata' ? 'AI Suggested' : 'Public Index'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-300">
                      {cand.countryName}
                      <span className="block text-[10px] text-slate-500">{cand.categoryName}</span>
                    </td>
                    <td className="py-2.5 px-3">
                      {cand.checkStatus === 'verified_live' ? (
                        <span className="text-emerald-400 font-semibold">
                          Verified Live ({cand.servers.length})
                        </span>
                      ) : cand.checkStatus === 'missing_url' ? (
                        <span className="text-amber-300 font-semibold">Missing URL</span>
                      ) : (
                        <span className="text-rose-400 font-semibold">Offline</span>
                      )}
                      <span className="block text-[10px] text-slate-400 max-w-xs truncate" title={cand.message}>
                        {cand.message}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-cyan-300 tabular-nums">
                      {cand.latencyMs ? `${cand.latencyMs} ms` : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap space-x-1.5">
                      {cand.checkStatus === 'verified_live' ? (
                        <button
                          disabled={approvingId === cand.id}
                          onClick={() => void handleApproveCandidate(cand, true)}
                          className="px-2.5 py-1 rounded-md bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#040711] font-bold cursor-pointer"
                        >
                          {approvingId === cand.id ? 'Saving...' : 'Approve & Publish'}
                        </button>
                      ) : (
                        <button
                          disabled={approvingId === cand.id}
                          onClick={() => void handleApproveCandidate(cand, false)}
                          className="px-2.5 py-1 rounded-md bg-[#0d1d3d] hover:bg-[#142b57] border border-amber-500/35 text-amber-200 font-medium cursor-pointer"
                        >
                          Save Pending
                        </button>
                      )}
                      <button
                        onClick={() => setPendingQueue((prev) => prev.filter((p) => p.id !== cand.id))}
                        className="px-2 py-1 rounded-md text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                      >
                        Reject
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Main Split: Assistant Command Chat + Quick Tasks & Activity Log */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Command Chat */}
        <div className="lg:col-span-7 bg-[#081022] border border-[#162344] rounded-2xl flex flex-col h-[520px] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#14203d] flex items-center justify-between">
            <h2 className="font-display font-semibold text-white text-sm flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-cyan-400" />
              Assistant Console (বাংলা / English)
            </h2>
            <span className="text-[11px] font-mono text-emerald-400">Live DB Connected</span>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex ${m.role === 'admin' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[88%] rounded-2xl px-4 py-2.5 text-sm whitespace-pre-wrap leading-relaxed ${
                    m.role === 'admin'
                      ? 'bg-cyan-500/20 border border-cyan-500/35 text-cyan-50'
                      : 'bg-[#0d1730] border border-[#1a2b52] text-slate-200'
                  }`}
                >
                  <p>{m.text}</p>
                  <p className="text-[10px] font-mono text-slate-400 mt-1.5 text-right">
                    {formatTime(m.ts)}
                  </p>
                </div>
              </div>
            ))}
            <div ref={chatEndRef} />
          </div>

          {/* Quick Command Chips */}
          <div className="px-4 py-2 border-t border-[#14203d] flex flex-wrap gap-1.5 bg-[#060b18]/60">
            {[
              { label: 'কোন চ্যানেল বন্ধ?', cmd: 'কোন চ্যানেল বন্ধ আছে?' },
              { label: 'অটো-ফিক্স চালাও', cmd: 'অটো-ফিক্স চালাও' },
              { label: 'BD ফিক্স', cmd: 'বাংলাদেশের চ্যানেল অটো-ফিক্স করো' },
              { label: 'কার্টুন যোগ', cmd: 'কার্টুন চ্যানেল যোগ করো' },
              { label: 'ডিসকভারি যোগ', cmd: 'ডিসকভারি ও অ্যানিম্যাল চ্যানেল যোগ করো' },
              { label: 'হেলথ রিপোর্ট', cmd: 'হেলথ রিপোর্ট দেখাও' },
            ].map((chip) => (
              <button
                key={chip.label}
                disabled={Boolean(runningTask)}
                onClick={() => void handleCommandSubmit(chip.cmd)}
                className="px-2.5 py-1 rounded-md bg-[#0d1730] border border-[#1a2b52] hover:border-cyan-500/45 text-[11px] text-slate-300 hover:text-cyan-200 cursor-pointer disabled:opacity-50"
              >
                {chip.label}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleCommandSubmit();
            }}
            className="p-3 border-t border-[#14203d] flex items-center gap-2"
          >
            <input
              type="text"
              value={commandInput}
              onChange={(e) => setCommandInput(e.target.value)}
              disabled={Boolean(runningTask)}
              placeholder='লিখুন: "কোন চ্যানেল বন্ধ আছে?" বা "অটো-ফিক্স চালাও"...'
              className="flex-1 px-3.5 py-2.5 rounded-lg bg-[#040711] border border-[#1a2b52] focus:border-cyan-500/60 focus:outline-none text-sm text-white placeholder:text-slate-500"
            />
            <button
              type="submit"
              disabled={Boolean(runningTask) || !commandInput.trim()}
              aria-label="Send command"
              className="p-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-[#040711] cursor-pointer"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>

        {/* Right Side: Quick Auto-Tasks + Live Log */}
        <div className="lg:col-span-5 space-y-5">
          {/* Quick Automated Actions */}
          <div className="bg-[#081022] border border-[#162344] rounded-2xl p-4 space-y-3">
            <h2 className="font-display font-semibold text-white text-sm flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              One-Click Smart Tasks
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                disabled={Boolean(runningTask)}
                onClick={() => void runFullScanAndRepair({ autoRepair: false })}
                className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-[#0d1730] border border-[#1a2b52] hover:border-cyan-500/40 text-xs text-slate-200 cursor-pointer disabled:opacity-50 text-left"
              >
                <Activity className="w-4 h-4 text-cyan-400 shrink-0" />
                Health Scan Only
              </button>
              <button
                disabled={Boolean(runningTask)}
                onClick={() => void runFixReportedChannels()}
                className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-[#0d1730] border border-[#1a2b52] hover:border-amber-500/40 text-xs text-slate-200 cursor-pointer disabled:opacity-50 text-left"
              >
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                Fix Reports ({openReports.length})
              </button>
              <button
                disabled={Boolean(runningTask)}
                onClick={() => void runLogoSync()}
                className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-[#0d1730] border border-[#1a2b52] hover:border-sky-500/40 text-xs text-slate-200 cursor-pointer disabled:opacity-50 text-left"
              >
                <ImagePlus className="w-4 h-4 text-sky-400 shrink-0" />
                Sync Missing Logos
              </button>
              <button
                disabled={Boolean(runningTask)}
                onClick={() => void runAutoAddPlayableChannels('kids')}
                className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-[#0d1730] border border-[#1a2b52] hover:border-emerald-500/40 text-xs text-slate-200 cursor-pointer disabled:opacity-50 text-left"
              >
                <PlusCircle className="w-4 h-4 text-emerald-400 shrink-0" />
                Add Kids &amp; Cartoons
              </button>
              <button
                disabled={Boolean(runningTask)}
                onClick={() => void runAutoAddPlayableChannels('discovery')}
                className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-[#0d1730] border border-[#1a2b52] hover:border-emerald-500/40 text-xs text-slate-200 cursor-pointer disabled:opacity-50 text-left"
              >
                <PlusCircle className="w-4 h-4 text-emerald-400 shrink-0" />
                Add Discovery &amp; Animal
              </button>
              <button
                disabled={Boolean(runningTask)}
                onClick={() => void runAutoAddPlayableChannels('bangladesh')}
                className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-[#0d1730] border border-[#1a2b52] hover:border-emerald-500/40 text-xs text-slate-200 cursor-pointer disabled:opacity-50 text-left"
              >
                <PlusCircle className="w-4 h-4 text-emerald-400 shrink-0" />
                Add BD Playable
              </button>
              <button
                disabled={Boolean(runningTask)}
                onClick={() => void runAutoAddPlayableChannels('india')}
                className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-[#0d1730] border border-[#1a2b52] hover:border-emerald-500/40 text-xs text-slate-200 cursor-pointer disabled:opacity-50 text-left"
              >
                <PlusCircle className="w-4 h-4 text-emerald-400 shrink-0" />
                Add India &amp; Bangla
              </button>
              <button
                disabled={Boolean(runningTask)}
                onClick={() => void runAutoAddPlayableChannels('sports')}
                className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-[#0d1730] border border-[#1a2b52] hover:border-emerald-500/40 text-xs text-slate-200 cursor-pointer disabled:opacity-50 text-left"
              >
                <PlusCircle className="w-4 h-4 text-emerald-400 shrink-0" />
                Add Sports Playable
              </button>
            </div>
          </div>

          {/* Live Repair Activity Log */}
          <div className="bg-[#081022] border border-[#162344] rounded-2xl overflow-hidden flex flex-col h-[288px]">
            <div className="px-4 py-3 border-b border-[#14203d] flex items-center justify-between">
              <h2 className="font-display font-semibold text-white text-sm">Repair Activity Log</h2>
              {logs.length > 0 && (
                <button
                  onClick={() => setLogs([])}
                  className="text-[11px] text-slate-400 hover:text-rose-300 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  Clear
                </button>
              )}
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {logs.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-8">
                  No assistant actions recorded yet. Run Auto-Fix or Auto-Add to see live results.
                </p>
              ) : (
                logs.map((entry) => (
                  <div
                    key={entry.id}
                    className={`rounded-lg border px-3 py-2 text-[11px] ${levelStyles[entry.level]}`}
                  >
                    <div className="flex items-center justify-between gap-2 font-medium">
                      <span className="truncate">{entry.channel || entry.level.toUpperCase()}</span>
                      <span className="font-mono text-[10px] opacity-80 shrink-0">{formatTime(entry.ts)}</span>
                    </div>
                    <p className="mt-0.5 opacity-90">{entry.message}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Channels Needing Attention */}
      <div className="bg-[#081022] border border-[#162344] rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#14203d] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display font-semibold text-white">Channels Needing Attention</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Offline, restricted, or Website Only channels saved in Cloud Firestore. Click Repair to check public backup streams.
            </p>
          </div>
          <Link to="/admin/channels" className="text-xs text-cyan-400 hover:text-cyan-300">
            Open full channel manager
          </Link>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#14203d] text-xs text-slate-400">
                <th className="py-3 px-5 font-medium">Channel</th>
                <th className="py-3 px-4 font-medium">Country</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium">Last Reason</th>
                <th className="py-3 px-5 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#121f3d]">
              {healthStats.problemList.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 px-5 text-center text-sm text-emerald-300">
                    <CheckCircle2 className="w-5 h-5 mx-auto mb-1.5 text-emerald-400" />
                    All saved channels are currently Online &amp; Verified!
                  </td>
                </tr>
              ) : (
                healthStats.problemList.slice(0, 30).map((ch) => (
                  <tr key={ch.id} className="hover:bg-[#0c1630]">
                    <td className="py-3 px-5 font-medium text-white">{ch.name}</td>
                    <td className="py-3 px-4 text-slate-300">{ch.countryName}</td>
                    <td className="py-3 px-4 text-xs text-slate-300">{formatStatusLabel(ch.status)}</td>
                    <td className="py-3 px-4 text-xs text-slate-400 max-w-xs truncate">
                      {ch.lastError || 'No active verified stream configured'}
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      <button
                        disabled={Boolean(runningTask)}
                        onClick={() => {
                          setRunningTask(`Repair ${ch.name}`);
                          void repairSingleChannel(ch).finally(() => setRunningTask(null));
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0d1730] border border-cyan-500/35 hover:bg-[#13254a] text-cyan-200 text-xs font-medium cursor-pointer disabled:opacity-50"
                      >
                        <Wrench className="w-3.5 h-3.5" />
                        Auto-Repair
                      </button>
                      <Link
                        to={`/channel/${ch.id}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 ml-2 rounded-lg bg-[#0d1730] border border-[#1a2b52] hover:border-cyan-500/35 text-slate-300 text-xs"
                      >
                        <Play className="w-3 h-3" />
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Honest Limitations Notice */}
      <div className="rounded-xl bg-[#0b1429] border border-[#172546] p-4 text-xs text-slate-400 leading-relaxed">
        <strong className="text-slate-200">Verification &amp; Rights Guarantee:</strong> The Monitor &amp; Repair Assistant only activates real, live, non-DRM streams that pass live reachability validation. Paid/DRM networks (such as Star Sports, Sky Sports, SuperSport) and offline broadcasters without free public feeds are honestly kept as <em>Website Only</em> with official broadcaster links — never replaced with fake streams or demo videos.
      </div>
    </div>
  );
};
