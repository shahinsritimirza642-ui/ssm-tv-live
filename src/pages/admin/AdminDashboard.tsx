import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { collection, doc, getCountFromServer, query, serverTimestamp, updateDoc, where } from 'firebase/firestore';
import { Activity, Archive, Bot, CheckCircle2, Database, DownloadCloud, Flag, Loader2, Plus, RefreshCw, Server, ShieldCheck, Trophy } from 'lucide-react';
import { useCatalog } from '../../context/CatalogContext';
import { INITIAL_CHANNELS, INITIAL_COUNTRIES } from '../../data/initialDirectory';
import { COUNTRY_CODE_BY_ID, countryCodeToFlag } from '../../lib/countryFlags';
import { db, firebaseProjectInfo } from '../../lib/firebase';
import { formatStatusLabel, validateStreamViaServer } from '../../lib/validators';

interface SystemStatusPayload {
  ok: boolean;
  uptimeSec?: number;
  memoryMb?: number;
  heapUsedMb?: number;
  responseMs?: number;
  apis?: {
    catalog?: { status: string; totalChannels: number; totalStreamsIndexed: number; fetchedAt: string };
    streamProxy?: { status: string; cachedManifests: number };
    aiAssistant?: { status: string; model: string | null };
    sportsScores?: { status: string };
  };
}

interface RecentAiLog {
  id: string;
  ts: string;
  level: string;
  channel?: string;
  message: string;
}

export const AdminDashboard: React.FC = () => {
  const {
    channels,
    dbChannels,
    allServers,
    countries,
    categories,
    isUsingInitialPreview,
    discoveryLoading,
    refreshDiscovery,
    seedInitialDirectory,
  } = useCatalog();

  const [userCount, setUserCount] = useState<number>(0);
  const [openReportCount, setOpenReportCount] = useState<number>(0);
  const [seeding, setSeeding] = useState(false);
  const [testingAll, setTestingAll] = useState(false);
  const [testProgress, setTestProgress] = useState<string | null>(null);
  const [seedMessage, setSeedMessage] = useState<string | null>(null);
  const [seedError, setSeedError] = useState<string | null>(null);
  const [testSummary, setTestSummary] = useState<string | null>(null);
  const [sysStatus, setSysStatus] = useState<SystemStatusPayload | null>(null);
  const [aiLogs, setAiLogs] = useState<RecentAiLog[]>([]);

  useEffect(() => {
    void (async () => {
      try {
        const usersSnap = await getCountFromServer(collection(db, 'users'));
        setUserCount(usersSnap.data().count);
      } catch {
        // ignore if empty
      }
      try {
        const reportsSnap = await getCountFromServer(
          query(collection(db, 'reports'), where('status', '==', 'open')),
        );
        setOpenReportCount(reportsSnap.data().count);
      } catch {
        // ignore if empty
      }
      try {
        const sysRes = await fetch('/api/admin/system-status');
        if (sysRes.ok) {
          setSysStatus((await sysRes.json()) as SystemStatusPayload);
        }
      } catch {
        // ignore transient health error
      }
      try {
        const rawLogs = localStorage.getItem('ssm_tv_assistant_logs_v1');
        if (rawLogs) {
          const parsed = JSON.parse(rawLogs) as RecentAiLog[];
          if (Array.isArray(parsed)) setAiLogs(parsed.slice(0, 6));
        }
      } catch {
        // ignore storage error
      }
    })();
  }, []);

  const totalChannels = channels.length;
  const sportsCount = channels.filter((c) => c.categoryId === 'sports').length;
  const activeChannelsCount = dbChannels.filter((c) => c.isActive).length;
  const activeOnline = channels.filter((c) => c.status === 'online').length;
  const pendingApprovalCount = dbChannels.filter((c) => !c.isActive || c.status === 'checking').length;
  const websiteOnlyCount = channels.filter((c) => c.status === 'no_stream').length;
  const offlineOrError = channels.filter(
    (c) => c.status === 'offline' || c.status === 'error' || c.status === 'drm_protected',
  ).length;
  const configuredServers = useMemo(
    () => allServers.filter((s) => s.streamUrl.trim().length > 0),
    [allServers],
  );
  const recentlyAdded = channels.slice(0, 10);

  const countryBreakdown = useMemo(() => {
    const map = new Map<string, { id: string; name: string; code: string; total: number; online: number; sports: number }>();
    for (const ch of channels) {
      const code = COUNTRY_CODE_BY_ID[ch.countryId] || 'INT';
      const cur = map.get(ch.countryId) || { id: ch.countryId, name: ch.countryName, code, total: 0, online: 0, sports: 0 };
      cur.total += 1;
      if (ch.status === 'online') cur.online += 1;
      if (ch.categoryId === 'sports') cur.sports += 1;
      map.set(ch.countryId, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)).slice(0, 18);
  }, [channels]);

  const categoryBreakdown = useMemo(() => {
    const map = new Map<string, { id: string; name: string; total: number; online: number }>();
    for (const ch of channels) {
      const cur = map.get(ch.categoryId) || { id: ch.categoryId, name: ch.categoryName || ch.categoryId, total: 0, online: 0 };
      cur.total += 1;
      if (ch.status === 'online') cur.online += 1;
      map.set(ch.categoryId, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  }, [channels]);

  const handleSeed = async () => {
    setSeeding(true);
    setSeedError(null);
    setSeedMessage(null);
    try {
      const result = await seedInitialDirectory();
      setSeedMessage(
        `Initialized Firestore: ${result.countries} countries, ${result.categories} categories, ${result.channels} new official channel entries, and ${result.servers} configurable server slots. Existing manual edits were preserved.`,
      );
    } catch (err) {
      setSeedError(err instanceof Error ? err.message : 'Failed to initialize directory.');
    } finally {
      setSeeding(false);
    }
  };

  const handleTestAllConfigured = async () => {
    if (!configuredServers.length) {
      setTestSummary('No configured stream URLs found in Firestore yet. Add authorized streams in Channels or Import & Verify.');
      return;
    }
    setTestingAll(true);
    setSeedError(null);
    setTestSummary(null);
    setTestProgress(`0 / ${configuredServers.length}`);

    let online = 0;
    let offline = 0;
    let authRequired = 0;
    let rateLimited = 0;
    let latencySum = 0;
    let latencyCount = 0;
    let checked = 0;
    const channelStats = new Map<string, { online: number; active: number; auth: number; rateLimited: number; offline: number; lastErr: string }>();

    try {
      for (let i = 0; i < configuredServers.length; i += 4) {
        const batch = configuredServers.slice(i, i + 4);
        await Promise.all(
          batch.map(async (srv) => {
            const res = await validateStreamViaServer({
              url: srv.streamUrl,
              protocol: srv.protocol,
              userAgent: srv.userAgent,
              referer: srv.referer,
              customHeaders: srv.customHeaders,
            });
            const isRateLimit = res.httpStatus === 429 || res.reasonCode === 'http_429';
            const srvStatus = res.valid
              ? 'online'
              : res.status === 'drm_protected'
                ? 'drm_protected'
                : res.status === 'expired'
                  ? 'expired'
                  : isRateLimit
                    ? 'error'
                    : 'offline';

            if (res.valid) {
              online += 1;
              if (res.latencyMs > 0) {
                latencySum += res.latencyMs;
                latencyCount += 1;
              }
            } else if (res.status === 'drm_protected') {
              authRequired += 1;
            } else if (isRateLimit) {
              rateLimited += 1;
            } else {
              offline += 1;
            }

            const cur = channelStats.get(srv.channelId) || { online: 0, active: 0, auth: 0, rateLimited: 0, offline: 0, lastErr: '' };
            if (srv.isActive) cur.active += 1;
            if (res.valid) cur.online += 1;
            else if (res.status === 'drm_protected') cur.auth += 1;
            else if (isRateLimit) cur.rateLimited += 1;
            else cur.offline += 1;
            if (!res.valid && !cur.lastErr) cur.lastErr = res.message.slice(0, 240);
            channelStats.set(srv.channelId, cur);

            const srvPatch: Record<string, unknown> = {
              lastStatus: srvStatus,
              lastLatencyMs: res.latencyMs,
              lastError: res.valid ? '' : res.message.slice(0, 300),
              lastCheckedAt: res.checkedAt,
              updatedAt: serverTimestamp(),
            };
            if (typeof res.httpStatus === 'number') srvPatch.lastHttpCode = res.httpStatus;
            await updateDoc(doc(db, 'stream_servers', srv.id), srvPatch);
            checked += 1;
          }),
        );
        setTestProgress(`${checked} / ${configuredServers.length}`);
      }

      const dbIdSet = new Set(dbChannels.map((c) => c.id));
      for (const [channelId, st] of channelStats.entries()) {
        if (!dbIdSet.has(channelId)) continue;
        const nextStatus =
          st.online > 0
            ? 'online'
            : st.rateLimited > 0
              ? 'error'
              : st.auth > 0
                ? 'drm_protected'
                : 'offline';
        await updateDoc(doc(db, 'channels', channelId), {
          status: nextStatus,
          lastError: st.online > 0 ? '' : st.lastErr,
          lastCheckedAt: new Date().toISOString(),
          updatedAt: serverTimestamp(),
        });
      }

      const avgMs = latencyCount > 0 ? Math.round(latencySum / latencyCount) : 0;
      setTestSummary(
        `Tested ${configuredServers.length} server(s): ${online} Online${avgMs ? ` (avg ${avgMs} ms)` : ''}, ${authRequired} Auth/Geo, ${rateLimited} Rate-Limited (HTTP 429), ${offline} Offline/Dead. Dead channels are now flagged Offline.`,
      );
    } catch (err) {
      setSeedError(err instanceof Error ? err.message : 'Batch stream test failed.');
    } finally {
      setTestingAll(false);
      setTestProgress(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">Dashboard</h1>
          <p className="text-sm text-slate-400 mt-1">
            Live overview of SSM TV global catalog, sports networks, stream verification, and Cloud Firestore.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            to="/admin/assistant"
            className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg bg-[#0d1730] border border-cyan-500/45 hover:bg-[#13254a] text-cyan-200 font-medium text-xs sm:text-sm whitespace-nowrap shrink-0"
          >
            <Bot className="w-4 h-4 text-cyan-400" />
            Monitor Assistant
          </Link>
          <button
            onClick={() => void handleTestAllConfigured()}
            disabled={testingAll}
            className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg bg-[#0d1730] border border-emerald-500/35 hover:bg-[#10263b] text-emerald-200 font-medium text-xs sm:text-sm whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            {testingAll ? <Loader2 className="w-4 h-4 animate-spin" /> : <Activity className="w-4 h-4" />}
            {testingAll && testProgress ? `Testing ${testProgress}...` : `Test All Streams (${configuredServers.length})`}
          </button>
          <button
            onClick={() => void refreshDiscovery(true)}
            disabled={discoveryLoading}
            className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg bg-[#0d1730] border border-[#1a2b52] hover:border-cyan-500/40 text-slate-200 font-medium text-xs sm:text-sm whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 ${discoveryLoading ? 'animate-spin text-cyan-400' : 'text-cyan-400'}`} />
            Refresh All Catalogs
          </button>
          <Link
            to="/admin/import"
            className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg bg-[#0d1730] border border-cyan-500/35 hover:bg-[#13254a] text-cyan-200 font-medium text-xs sm:text-sm whitespace-nowrap shrink-0"
          >
            Import &amp; Verify
          </Link>
          <Link
            to="/admin/channels?new=1"
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#040711] font-semibold text-xs sm:text-sm whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Add Channel
          </Link>
        </div>
      </div>

      {/* Firestore Directory Bootstrap / Sync Banner */}
      <div className="rounded-2xl bg-[#091836] border border-cyan-500/35 p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-display font-semibold text-white flex items-center gap-2">
            <Database className="w-4 h-4 text-cyan-400" />
            {isUsingInitialPreview
              ? 'Initialize Official Global Directory in Cloud Firestore'
              : 'Sync New Official Broadcasters Safely'}
          </h2>
          <p className="text-sm text-slate-300">
            Adds missing entries from {INITIAL_COUNTRIES.length} country regions, 12 categories, and {INITIAL_CHANNELS.length} curated official broadcasters (including South Africa, Australia, UK, New Zealand, West Indies, UAE, Kolkata/Bengali, India, Pakistan, and Bangladesh). Existing manual edits and approved servers are never overwritten.
          </p>
        </div>
        <button
          onClick={() => void handleSeed()}
          disabled={seeding}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-[#040711] font-semibold text-sm whitespace-nowrap shrink-0 cursor-pointer"
        >
          {seeding ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
          {seeding ? 'Syncing...' : isUsingInitialPreview ? 'Seed Official Directory' : 'Sync New Entries'}
        </button>
      </div>

      {seedMessage && (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-4 flex items-start gap-2.5 text-sm text-emerald-300">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{seedMessage}</span>
        </div>
      )}
      {testSummary && (
        <div className="rounded-xl bg-cyan-500/10 border border-cyan-500/30 p-4 flex items-start gap-2.5 text-sm text-cyan-200">
          <Activity className="w-4 h-4 shrink-0 mt-0.5 text-cyan-400" />
          <span>{testSummary}</span>
        </div>
      )}
      {seedError && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-4 text-sm text-rose-300">
          {seedError}
        </div>
      )}

      {/* KPI Metrics Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5">
        <div className="bg-[#081022] border border-[#162344] rounded-xl p-4">
          <p className="text-xs text-slate-400">Total Channels</p>
          <p className="font-display text-2xl sm:text-3xl font-bold text-white tabular-nums mt-1">{totalChannels}</p>
        </div>
        <div className="bg-[#081022] border border-[#162344] rounded-xl p-4">
          <p className="text-xs text-slate-400">Active (DB)</p>
          <p className="font-display text-2xl sm:text-3xl font-bold text-cyan-300 tabular-nums mt-1">{activeChannelsCount}</p>
        </div>
        <div className="bg-[#081022] border border-[#162344] rounded-xl p-4">
          <p className="text-xs text-slate-400">Online &amp; Verified</p>
          <p className="font-display text-2xl sm:text-3xl font-bold text-emerald-400 tabular-nums mt-1">{activeOnline}</p>
        </div>
        <Link to="/admin/channels?status=pending" className="bg-[#081022] hover:border-amber-500/40 border border-[#162344] rounded-xl p-4 transition-colors">
          <p className="text-xs text-slate-400">Pending Approval</p>
          <p className="font-display text-2xl sm:text-3xl font-bold text-amber-300 tabular-nums mt-1">{pendingApprovalCount}</p>
        </Link>
        <div className="bg-[#081022] border border-[#162344] rounded-xl p-4">
          <p className="text-xs text-slate-400 flex items-center gap-1">
            <Trophy className="w-3.5 h-3.5 text-amber-400" />
            Sports / Web Only
          </p>
          <p className="font-display text-2xl sm:text-3xl font-bold text-slate-200 tabular-nums mt-1">
            {sportsCount}<span className="text-sm font-normal text-slate-500">/{websiteOnlyCount}</span>
          </p>
        </div>
        <Link to="/admin/channels?status=offline" className="bg-[#081022] hover:border-rose-500/40 border border-[#162344] rounded-xl p-4 transition-colors">
          <p className="text-xs text-slate-400">Offline / Auth</p>
          <p className="font-display text-2xl sm:text-3xl font-bold text-rose-400 tabular-nums mt-1">{offlineOrError}</p>
        </Link>
      </div>

      {/* Professional Operations Hub Quick Links */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <Link to="/admin/channels?status=offline" className="bg-[#081022] hover:border-cyan-500/40 border border-[#162344] rounded-xl p-3.5 flex items-center gap-2.5 text-xs font-medium text-slate-200 transition-colors">
          <Activity className="w-4 h-4 text-cyan-400 shrink-0" />
          URL Checker
        </Link>
        <Link to="/admin/import" className="bg-[#081022] hover:border-cyan-500/40 border border-[#162344] rounded-xl p-3.5 flex items-center gap-2.5 text-xs font-medium text-slate-200 transition-colors">
          <DownloadCloud className="w-4 h-4 text-emerald-400 shrink-0" />
          Bulk Import
        </Link>
        <Link to="/admin/channels?status=pending" className="bg-[#081022] hover:border-amber-500/40 border border-[#162344] rounded-xl p-3.5 flex items-center gap-2.5 text-xs font-medium text-slate-200 transition-colors">
          <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0" />
          Approval System
        </Link>
        <Link to="/admin/backup" className="bg-[#081022] hover:border-cyan-500/40 border border-[#162344] rounded-xl p-3.5 flex items-center gap-2.5 text-xs font-medium text-slate-200 transition-colors">
          <Archive className="w-4 h-4 text-sky-400 shrink-0" />
          Auto Backup
        </Link>
        <Link to="/admin/reports" className="bg-[#081022] hover:border-rose-500/40 border border-[#162344] rounded-xl p-3.5 flex items-center gap-2.5 text-xs font-medium text-slate-200 transition-colors">
          <Flag className="w-4 h-4 text-rose-400 shrink-0" />
          Error Logs ({openReportCount})
        </Link>
      </div>

      {/* Secondary Stats Row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Link to="/admin/countries" className="bg-[#081022] hover:border-cyan-500/35 border border-[#162344] rounded-xl p-4 flex items-center justify-between transition-colors">
          <span className="text-sm text-slate-300">Countries</span>
          <span className="font-mono text-lg font-semibold text-white tabular-nums">{countries.length}</span>
        </Link>
        <Link to="/admin/categories" className="bg-[#081022] hover:border-cyan-500/35 border border-[#162344] rounded-xl p-4 flex items-center justify-between transition-colors">
          <span className="text-sm text-slate-300">Categories</span>
          <span className="font-mono text-lg font-semibold text-white tabular-nums">{categories.length}</span>
        </Link>
        <Link to="/admin/users" className="bg-[#081022] hover:border-cyan-500/35 border border-[#162344] rounded-xl p-4 flex items-center justify-between transition-colors">
          <span className="text-sm text-slate-300">Users</span>
          <span className="font-mono text-lg font-semibold text-cyan-300 tabular-nums">{userCount}</span>
        </Link>
        <Link to="/admin/reports" className="bg-[#081022] hover:border-cyan-500/35 border border-[#162344] rounded-xl p-4 flex items-center justify-between transition-colors">
          <span className="text-sm text-slate-300">Open Reports</span>
          <span className="font-mono text-lg font-semibold text-amber-300 tabular-nums">{openReportCount}</span>
        </Link>
      </div>

      {/* Country-wise Breakdown */}
      <div className="bg-[#081022] border border-[#162344] rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#14203d] flex items-center justify-between">
          <h2 className="font-display font-semibold text-white">Country-wise Channel Breakdown</h2>
          <Link to="/admin/countries" className="text-xs text-cyan-400 hover:text-cyan-300">
            Manage countries
          </Link>
        </div>
        <div className="p-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {countryBreakdown.map((item) => (
            <div key={item.id} className="rounded-xl bg-[#0b1429] border border-[#172546] p-3 space-y-1">
              <div className="flex items-center gap-1.5 text-xs text-slate-200 font-medium truncate">
                <span aria-hidden="true">{countryCodeToFlag(item.code)}</span>
                <span className="truncate">{item.name}</span>
              </div>
              <div className="flex items-baseline justify-between font-mono text-[11px]">
                <span className="text-white font-semibold tabular-nums">{item.total} ch</span>
                <span className="text-emerald-400 tabular-nums">{item.online} live</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Category-wise Breakdown */}
      <div className="bg-[#081022] border border-[#162344] rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#14203d] flex items-center justify-between">
          <h2 className="font-display font-semibold text-white">Category-wise Channel Breakdown</h2>
          <Link to="/admin/categories" className="text-xs text-cyan-400 hover:text-cyan-300">
            Manage categories
          </Link>
        </div>
        <div className="p-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {categoryBreakdown.map((item) => (
            <div key={item.id} className="rounded-xl bg-[#0b1429] border border-[#172546] p-3 space-y-1">
              <p className="text-xs text-slate-200 font-medium truncate">{item.name}</p>
              <div className="flex items-baseline justify-between font-mono text-[11px]">
                <span className="text-white font-semibold tabular-nums">{item.total} ch</span>
                <span className="text-emerald-400 tabular-nums">{item.online} live</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Server Health, API Status & AI Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-[#081022] border border-[#162344] rounded-2xl p-5 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="font-display font-semibold text-white text-sm flex items-center gap-2">
              <Server className="w-4 h-4 text-cyan-400" />
              Server Health &amp; API Status
            </h2>
            <span className={`font-mono ${sysStatus?.ok ? 'text-emerald-400' : 'text-amber-300'}`}>
              {sysStatus?.ok ? `Online (${sysStatus.responseMs} ms)` : 'Checking...'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2.5 text-slate-300">
            <div className="rounded-lg bg-[#0b1429] border border-[#172546] p-2.5">
              <p className="text-slate-500">Catalog Index API</p>
              <p className="font-mono text-emerald-400 mt-0.5">
                {sysStatus?.apis?.catalog?.status === 'online'
                  ? `${sysStatus.apis.catalog.totalChannels.toLocaleString()} ch`
                  : '—'}
              </p>
            </div>
            <div className="rounded-lg bg-[#0b1429] border border-[#172546] p-2.5">
              <p className="text-slate-500">Stream Relay Proxy</p>
              <p className="font-mono text-emerald-400 mt-0.5">
                {sysStatus?.apis?.streamProxy?.status === 'online' ? 'Active' : '—'}
              </p>
            </div>
            <div className="rounded-lg bg-[#0b1429] border border-[#172546] p-2.5">
              <p className="text-slate-500">AI Channel Assistant</p>
              <p className={`font-mono mt-0.5 ${sysStatus?.apis?.aiAssistant?.status === 'online' ? 'text-cyan-300' : 'text-amber-300'}`}>
                {sysStatus?.apis?.aiAssistant?.status === 'online'
                  ? sysStatus.apis.aiAssistant.model || 'Online'
                  : 'Unconfigured'}
              </p>
            </div>
            <div className="rounded-lg bg-[#0b1429] border border-[#172546] p-2.5">
              <p className="text-slate-500">Server Memory / Uptime</p>
              <p className="font-mono text-slate-200 mt-0.5">
                {sysStatus?.memoryMb ? `${sysStatus.memoryMb} MB · ${Math.round((sysStatus.uptimeSec || 0) / 60)}m` : '—'}
              </p>
            </div>
          </div>
          <p className="text-slate-500 font-mono truncate">
            Firestore: {firebaseProjectInfo.projectId} ({firebaseProjectInfo.databaseId})
          </p>
        </div>

        <div className="bg-[#081022] border border-[#162344] rounded-2xl p-5 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="font-display font-semibold text-white text-sm flex items-center gap-2">
              <Bot className="w-4 h-4 text-cyan-400" />
              Recent AI Assistant Activity
            </h2>
            <Link to="/admin/assistant" className="text-cyan-400 hover:text-cyan-300">
              Open Assistant
            </Link>
          </div>
          {aiLogs.length === 0 ? (
            <p className="text-slate-500 py-4">
              No assistant logs recorded in this browser yet. Open the AI Assistant to discover channels or run Auto-Fix.
            </p>
          ) : (
            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {aiLogs.map((entry) => (
                <div key={entry.id} className="rounded-lg bg-[#0b1429] border border-[#172546] px-3 py-1.5 flex items-center justify-between gap-2">
                  <span className="text-slate-200 truncate">
                    {entry.channel ? <strong>{entry.channel}: </strong> : null}
                    {entry.message}
                  </span>
                  <span className="font-mono text-[10px] text-slate-500 shrink-0">
                    {new Date(entry.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Recent Channels Table */}
      <div className="bg-[#081022] border border-[#162344] rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#14203d] flex items-center justify-between">
          <h2 className="font-display font-semibold text-white">Directory Channels</h2>
          <Link to="/admin/channels" className="text-xs text-cyan-400 hover:text-cyan-300">
            Manage all
          </Link>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#14203d] text-xs text-slate-400">
                <th className="py-3 px-5 font-medium">Channel</th>
                <th className="py-3 px-4 font-medium">Server Status</th>
                <th className="py-3 px-4 font-medium">Playback</th>
                <th className="py-3 px-4 font-medium">Response Time</th>
                <th className="py-3 px-5 font-medium">Error Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#121f3d]">
              {recentlyAdded.map((ch) => {
                const chSrvs = allServers.filter((s) => s.channelId === ch.id && s.isActive && s.streamUrl.trim());
                const onlineSrvs = chSrvs.filter((s) => s.lastStatus === 'online');
                const fastest = [...chSrvs]
                  .filter((s) => typeof s.lastLatencyMs === 'number' && s.lastLatencyMs > 0)
                  .sort((a, b) => (a.lastLatencyMs || 99999) - (b.lastLatencyMs || 99999))[0];
                const hasRelay = chSrvs.some((s) => s.streamUrl.toLowerCase().startsWith('http://'));
                const playbackText =
                  onlineSrvs.length > 0
                    ? hasRelay
                      ? 'Ready (Relay)'
                      : 'Ready (Direct)'
                    : ch.status === 'offline'
                      ? 'Offline'
                      : ch.status === 'drm_protected'
                        ? 'Restricted'
                        : chSrvs.length > 0
                          ? 'Needs Check'
                          : 'No Stream';
                const errText = ch.lastError || chSrvs.find((s) => s.lastError)?.lastError || '';
                return (
                  <tr key={ch.id} className="hover:bg-[#0c1630]">
                    <td className="py-3 px-5 font-medium text-white">
                      {ch.name}
                      <span className="block text-[11px] font-normal text-slate-500">{ch.countryName} · {ch.categoryName}</span>
                    </td>
                    <td className="py-3 px-4 text-xs font-mono text-slate-300 tabular-nums">
                      {onlineSrvs.length}/{chSrvs.length} online
                      <span className="block font-sans text-[11px] text-slate-400">{formatStatusLabel(ch.status)}</span>
                    </td>
                    <td className="py-3 px-4 text-xs font-medium">
                      <span
                        className={
                          playbackText.startsWith('Ready')
                            ? 'text-emerald-400'
                            : playbackText === 'Offline' || playbackText === 'Restricted'
                              ? 'text-rose-400'
                              : 'text-slate-300'
                        }
                      >
                        {playbackText}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-cyan-300 tabular-nums">
                      {fastest?.lastLatencyMs ? `${fastest.lastLatencyMs} ms` : '—'}
                    </td>
                    <td className="py-3 px-5 text-xs text-slate-400 max-w-xs truncate" title={errText || undefined}>
                      {errText || <span className="text-emerald-400/80">None</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
