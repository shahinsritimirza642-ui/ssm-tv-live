import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Check,
  CheckCircle2,
  Edit3,
  Loader2,
  Plus,
  Power,
  Radio,
  Save,
  Search,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { useCatalog } from '../../context/CatalogContext';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  formatStatusLabel,
  isValidHttpUrl,
  slugifyId,
  validateStreamViaServer,
} from '../../lib/validators';
import { ChannelLogo } from '../../components/ChannelLogo';
import type {
  Channel,
  ChannelStatus,
  ChannelStreamFormat,
  ServerStatus,
  StreamProtocol,
  StreamValidationResponse,
} from '../../types/tv';

interface ServerDraft {
  serverSlot: number;
  serverName: string;
  streamUrl: string;
  protocol: StreamProtocol;
  quality: string;
  priority: number;
  isActive: boolean;
  userAgent: string;
  referer: string;
  customHeaders: string;
  lastStatus: ServerStatus;
  lastHttpCode?: number;
  lastLatencyMs?: number;
  lastError?: string;
  lastCheckedAt?: string;
}

function emptyDraftServers(): ServerDraft[] {
  return [1, 2, 3, 4, 5].map((slot) => ({
    serverSlot: slot,
    serverName: `Server ${slot}`,
    streamUrl: '',
    protocol: 'HLS',
    quality: slot === 1 ? '1080p' : slot === 2 ? '720p' : 'Auto',
    priority: slot,
    isActive: false,
    userAgent: '',
    referer: '',
    customHeaders: '',
    lastStatus: 'no_stream',
  }));
}

export const AdminChannels: React.FC = () => {
  const { channels, countries, categories, serversByChannel } = useCatalog();
  const [searchParams, setSearchParams] = useSearchParams();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'online' | 'offline' | 'pending' | 'disabled' | 'error'>(() => {
    const raw = searchParams.get('status');
    return raw === 'pending' || raw === 'offline' || raw === 'online' || raw === 'error' || raw === 'disabled' || raw === 'active'
      ? raw
      : 'all';
  });
  const [editingChannel, setEditingChannel] = useState<Channel | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  // Channel form fields
  const [name, setName] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [countryId, setCountryId] = useState(countries[0]?.id || 'bangladesh');
  const [language, setLanguage] = useState('Bengali');
  const [categoryId, setCategoryId] = useState(categories[0]?.id || 'news');
  const [broadcaster, setBroadcaster] = useState('');
  const [description, setDescription] = useState('');
  const [officialWebsiteUrl, setOfficialWebsiteUrl] = useState('');
  const [streamFormat, setStreamFormat] = useState<ChannelStreamFormat>('HLS');
  const [status, setStatus] = useState<ChannelStatus>('no_stream');
  const [isActive, setIsActive] = useState(true);
  const [isFeatured, setIsFeatured] = useState(false);
  const [serverDrafts, setServerDrafts] = useState<ServerDraft[]>(emptyDraftServers());

  const [saving, setSaving] = useState(false);
  const [validatingSlot, setValidatingSlot] = useState<number | null>(null);
  const [lookingUpSources, setLookingUpSources] = useState(false);
  const [lookupMessage, setLookupMessage] = useState<string | null>(null);
  const [slotResults, setSlotResults] = useState<Record<number, StreamValidationResponse>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const openNewModal = () => {
    setEditingChannel(null);
    setName('');
    setLogoUrl('');
    setCountryId(countries[0]?.id || 'bangladesh');
    setLanguage('Bengali');
    setCategoryId(categories[0]?.id || 'news');
    setBroadcaster('');
    setDescription('');
    setOfficialWebsiteUrl('');
    setStreamFormat('HLS');
    setStatus('no_stream');
    setIsActive(true);
    setIsFeatured(false);
    setServerDrafts(emptyDraftServers());
    setSlotResults({});
    setFormError(null);
    setIsModalOpen(true);
  };

  const openEditModal = (ch: Channel) => {
    setEditingChannel(ch);
    setName(ch.name);
    setLogoUrl(ch.logoUrl || '');
    setCountryId(ch.countryId);
    setLanguage(ch.language);
    setCategoryId(ch.categoryId);
    setBroadcaster(ch.broadcaster);
    setDescription(ch.description);
    setOfficialWebsiteUrl(ch.officialWebsiteUrl);
    setStreamFormat(ch.streamFormat);
    setStatus(ch.status);
    setIsActive(ch.isActive);
    setIsFeatured(Boolean(ch.isFeatured));

    const existingServers = serversByChannel[ch.id] || [];
    const filled: ServerDraft[] = [1, 2, 3, 4, 5].map((slot) => {
      const match = existingServers.find((s) => s.serverSlot === slot);
      if (match) {
        return {
          serverSlot: slot,
          serverName: match.serverName,
          streamUrl: match.streamUrl,
          protocol: match.protocol,
          quality: match.quality,
          priority: match.priority,
          isActive: match.isActive,
          userAgent: match.userAgent || '',
          referer: match.referer || '',
          customHeaders: match.customHeaders || '',
          lastStatus: match.lastStatus,
          lastHttpCode: match.lastHttpCode,
          lastLatencyMs: match.lastLatencyMs,
          lastError: match.lastError,
          lastCheckedAt: match.lastCheckedAt,
        };
      }
      return emptyDraftServers()[slot - 1];
    });
    setServerDrafts(filled);
    setSlotResults({});
    setLookupMessage(null);
    setFormError(null);
    setIsModalOpen(true);
  };

  // Handle query params (?new=1 or ?edit=<id>)
  useEffect(() => {
    if (searchParams.get('new') === '1') {
      openNewModal();
      setSearchParams({});
      return;
    }
    const editId = searchParams.get('edit');
    if (editId) {
      const target = channels.find((c) => c.id === editId);
      if (target) openEditModal(target);
      setSearchParams({});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return channels.filter((c) => {
      if (statusFilter === 'active' && !c.isActive) return false;
      if (statusFilter === 'pending' && c.isActive && c.status !== 'checking') return false;
      if (statusFilter === 'disabled' && c.isActive) return false;
      if (statusFilter === 'online' && c.status !== 'online') return false;
      if (statusFilter === 'offline' && c.status !== 'offline') return false;
      if (statusFilter === 'error' && c.status !== 'error' && c.status !== 'drm_protected') return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.countryName.toLowerCase().includes(q) ||
        c.categoryName.toLowerCase().includes(q) ||
        c.broadcaster.toLowerCase().includes(q)
      );
    });
  }, [channels, search, statusFilter]);

  const handleToggleActive = async (ch: Channel) => {
    try {
      await updateDoc(doc(db, 'channels', ch.id), {
        isActive: !ch.isActive,
        updatedAt: serverTimestamp(),
      });
      setToast(`${ch.name} is now ${!ch.isActive ? 'Enabled (Public)' : 'Disabled (Hidden)'}.`);
      setTimeout(() => setToast(null), 2500);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `channels/${ch.id}`);
    }
  };

  const handleQuickApprove = async (ch: Channel) => {
    try {
      const hasOnline = (serversByChannel[ch.id] || []).some((s) => s.isActive && s.lastStatus === 'online');
      await updateDoc(doc(db, 'channels', ch.id), {
        isActive: true,
        status: hasOnline ? 'online' : ch.status === 'checking' ? 'no_stream' : ch.status,
        updatedAt: serverTimestamp(),
      });
      setToast(`Approved ${ch.name} for Public App.`);
      setTimeout(() => setToast(null), 2500);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `channels/${ch.id}`);
    }
  };

  const updateServerDraft = (slot: number, patch: Partial<ServerDraft>) => {
    setServerDrafts((prev) => prev.map((s) => (s.serverSlot === slot ? { ...s, ...patch } : s)));
  };

  const handleValidateSlot = async (srv: ServerDraft) => {
    setValidatingSlot(srv.serverSlot);
    setFormError(null);
    try {
      const result = await validateStreamViaServer({
        url: srv.streamUrl,
        protocol: srv.protocol,
        userAgent: srv.userAgent,
        referer: srv.referer,
        customHeaders: srv.customHeaders,
      });
      setSlotResults((prev) => ({ ...prev, [srv.serverSlot]: result }));
      updateServerDraft(srv.serverSlot, {
        lastStatus: result.status,
        lastHttpCode: result.httpStatus ?? undefined,
        lastLatencyMs: result.latencyMs,
        lastError: result.message,
        lastCheckedAt: result.checkedAt,
      });
      if (result.valid && result.detectedProtocol !== 'UNKNOWN') {
        setStreamFormat(result.detectedProtocol);
        setStatus('online');
      } else if (result.status === 'offline' || result.status === 'error') {
        setStatus((curr) => (curr === 'online' ? curr : result.status === 'offline' ? 'offline' : 'error'));
      } else if (result.status === 'drm_protected') {
        setStatus((curr) => (curr === 'online' ? curr : 'drm_protected'));
      }
    } finally {
      setValidatingSlot(null);
    }
  };

  const handleLookupPublicStreams = async () => {
    if (!name.trim()) {
      setFormError('Enter a channel name first before looking up public sources.');
      return;
    }
    setLookingUpSources(true);
    setLookupMessage(null);
    setFormError(null);
    try {
      const selectedCountry = countries.find((c) => c.id === countryId);
      const params = new URLSearchParams({
        name: name.trim(),
        country: selectedCountry?.code || '',
      });
      const res = await fetch(`/api/catalog/channel-streams?${params.toString()}`);
      const data = (await res.json()) as {
        found?: boolean;
        officialWebsiteUrl?: string;
        logoUrl?: string;
        streams?: Array<{ url: string; protocol: StreamProtocol; quality: string; userAgent?: string; referer?: string }>;
        message?: string;
      };
      if (!data.found) {
        setLookupMessage(data.message || 'No matching entry found in public directory.');
        return;
      }
      if (!officialWebsiteUrl && data.officialWebsiteUrl) {
        setOfficialWebsiteUrl(data.officialWebsiteUrl);
      }
      if (!logoUrl && data.logoUrl) {
        setLogoUrl(data.logoUrl);
      }
      if (data.streams && data.streams.length > 0) {
        setServerDrafts((prev) =>
          prev.map((slotDraft, idx) => {
            const candidate = data.streams?.[idx];
            if (!candidate || slotDraft.streamUrl.trim()) return slotDraft;
            return {
              ...slotDraft,
              streamUrl: candidate.url,
              protocol: candidate.protocol || 'HLS',
              quality: candidate.quality || slotDraft.quality,
              userAgent: candidate.userAgent || '',
              referer: candidate.referer || '',
              isActive: false, // Never auto-enable until validated!
              lastStatus: 'unchecked',
            };
          }),
        );
        setLookupMessage(
          `Loaded ${data.streams.length} candidate stream(s) into empty slots (kept inactive). Click Validate Stream on each slot before enabling.`,
        );
      } else {
        setLookupMessage(data.message || 'No public direct stream listed — Website Only.');
      }
    } catch (err) {
      setLookupMessage(err instanceof Error ? err.message : 'Source lookup failed.');
    } finally {
      setLookingUpSources(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!name.trim()) {
      setFormError('Channel name is required.');
      return;
    }
    if (!isValidHttpUrl(logoUrl)) {
      setFormError('Logo URL must start with http:// or https://.');
      return;
    }
    if (!isValidHttpUrl(officialWebsiteUrl)) {
      setFormError('Official Website URL must start with http:// or https://.');
      return;
    }
    for (const srv of serverDrafts) {
      if (srv.streamUrl.trim() && !isValidHttpUrl(srv.streamUrl)) {
        setFormError(`${srv.serverName} URL must start with http:// or https://.`);
        return;
      }
      if (srv.referer.trim() && !isValidHttpUrl(srv.referer)) {
        setFormError(`${srv.serverName} Referer must start with http:// or https://.`);
        return;
      }
    }

    const country = countries.find((c) => c.id === countryId);
    const category = categories.find((c) => c.id === categoryId);
    const channelId = editingChannel ? editingChannel.id : slugifyId(name, 80);

    const activeServerCount = serverDrafts.filter((s) => s.isActive && s.streamUrl.trim()).length;
    const anyOnline = serverDrafts.some((s) => s.isActive && s.lastStatus === 'online');
    const derivedStatus: ChannelStatus =
      activeServerCount === 0
        ? 'no_stream'
        : anyOnline
          ? 'online'
          : status === 'online'
            ? 'checking'
            : status;

    setSaving(true);
    try {
      const channelPayload = {
        name: name.trim().slice(0, 120),
        logoUrl: logoUrl.trim().slice(0, 512),
        countryId: country?.id || countryId,
        countryName: (country?.name || 'Other Countries').slice(0, 80),
        language: (language.trim() || 'Unknown').slice(0, 60),
        categoryId: category?.id || categoryId,
        categoryName: (category?.name || 'General Entertainment').slice(0, 80),
        broadcaster: (broadcaster.trim() || name.trim()).slice(0, 120),
        description: description.trim().slice(0, 1200),
        officialWebsiteUrl: officialWebsiteUrl.trim().slice(0, 512),
        streamFormat: activeServerCount === 0 ? 'NONE' : streamFormat,
        status: derivedStatus,
        isActive,
        isFeatured,
        activeServerCount,
        updatedAt: serverTimestamp(),
      };

      const chRef = doc(db, 'channels', channelId);
      const chSnap = await getDoc(chRef);
      if (chSnap.exists()) {
        await updateDoc(chRef, channelPayload);
      } else {
        await setDoc(chRef, {
          id: channelId,
          ...channelPayload,
          sortOrder: editingChannel?.sortOrder ?? channels.length + 1,
          createdAt: serverTimestamp(),
        });
      }

      // Save all 5 server slots atomically in a batch
      const batch = writeBatch(db);
      for (const srv of serverDrafts) {
        const serverId = `${channelId}_s${srv.serverSlot}`;
        const srvRef = doc(db, 'stream_servers', serverId);
        const existingSrv = (serversByChannel[channelId] || []).find((s) => s.id === serverId);
        const serverData = {
          id: serverId,
          channelId,
          serverSlot: srv.serverSlot,
          serverName: (srv.serverName.trim() || `Server ${srv.serverSlot}`).slice(0, 80),
          streamUrl: srv.streamUrl.trim().slice(0, 1024),
          protocol: srv.protocol,
          quality: (srv.quality.trim() || 'Auto').slice(0, 32),
          priority: Math.max(1, Math.min(10, Number(srv.priority) || srv.serverSlot)),
          isActive: srv.isActive && Boolean(srv.streamUrl.trim()),
          userAgent: srv.userAgent.trim().slice(0, 256),
          referer: srv.referer.trim().slice(0, 512),
          customHeaders: srv.customHeaders.trim().slice(0, 1024),
          lastStatus: srv.streamUrl.trim() ? srv.lastStatus : 'no_stream',
          ...(typeof srv.lastHttpCode === 'number' ? { lastHttpCode: srv.lastHttpCode } : {}),
          ...(typeof srv.lastLatencyMs === 'number' ? { lastLatencyMs: srv.lastLatencyMs } : {}),
          ...(srv.lastError ? { lastError: srv.lastError.slice(0, 400) } : {}),
          ...(srv.lastCheckedAt ? { lastCheckedAt: srv.lastCheckedAt.slice(0, 64) } : {}),
          updatedAt: serverTimestamp(),
        };

        if (existingSrv) {
          const { id: _id, channelId: _ch, ...updateFields } = serverData;
          batch.update(srvRef, updateFields);
        } else {
          batch.set(srvRef, {
            ...serverData,
            createdAt: serverTimestamp(),
          });
        }
      }
      await batch.commit();

      setToast(`${editingChannel ? 'Updated' : 'Added'} ${name.trim()} with 5 server slots.`);
      setTimeout(() => setToast(null), 3500);
      setIsModalOpen(false);
    } catch (err) {
      try {
        handleFirestoreError(err, editingChannel ? OperationType.UPDATE : OperationType.CREATE, `channels/${channelId}`);
      } catch (wrapped) {
        setFormError(wrapped instanceof Error ? wrapped.message : 'Failed to save channel.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (ch: Channel) => {
    try {
      await deleteDoc(doc(db, 'channels', ch.id));
      const existingServers = serversByChannel[ch.id] || [];
      if (existingServers.length) {
        const batch = writeBatch(db);
        for (const srv of existingServers) {
          batch.delete(doc(db, 'stream_servers', srv.id));
        }
        await batch.commit();
      }
      setToast(`Deleted ${ch.name}.`);
      setTimeout(() => setToast(null), 3000);
    } catch (err) {
      console.error('Delete failed:', err);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">Channels &amp; Servers</h1>
          <p className="text-sm text-slate-400 mt-1">
            Add channels, upload logo URLs, and configure up to 5 authorized stream servers with live validation.
          </p>
        </div>

        <button
          onClick={openNewModal}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#040711] font-semibold text-sm whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Add Channel
        </button>
      </div>

      {toast && (
        <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-4 py-2.5 text-sm text-emerald-300">
          {toast}
        </div>
      )}

      {/* Search + Health Filter Pills */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search channels..."
            className="w-full pl-10 pr-4 py-2 rounded-lg bg-[#081022] border border-[#162344] focus:border-cyan-500 focus:outline-none text-sm text-white"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {([
            ['all', 'All'],
            ['active', 'Active'],
            ['online', 'Online'],
            ['offline', 'Offline'],
            ['pending', 'Pending'],
            ['disabled', 'Disabled'],
            ['error', 'Error / Auth'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setStatusFilter(key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                statusFilter === key
                  ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-200'
                  : 'bg-[#081022] border-[#162344] text-slate-300 hover:border-cyan-500/35'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="bg-[#081022] border border-[#162344] rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#14203d] text-xs text-slate-400">
                <th className="py-3 px-4 font-medium">Channel</th>
                <th className="py-3 px-4 font-medium">Server Status</th>
                <th className="py-3 px-4 font-medium">Playback</th>
                <th className="py-3 px-4 font-medium">Response Time</th>
                <th className="py-3 px-4 font-medium">Error Status</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#121f3d]">
              {filtered.map((ch) => {
                const activeSrvs = (serversByChannel[ch.id] || []).filter(
                  (s) => s.isActive && s.streamUrl.trim(),
                );
                const onlineSrvs = activeSrvs.filter((s) => s.lastStatus === 'online');
                const fastest = [...activeSrvs]
                  .filter((s) => typeof s.lastLatencyMs === 'number' && s.lastLatencyMs > 0)
                  .sort((a, b) => (a.lastLatencyMs || 99999) - (b.lastLatencyMs || 99999))[0];
                const hasHttpRelay = activeSrvs.some((s) => s.streamUrl.toLowerCase().startsWith('http://'));
                const playbackText =
                  onlineSrvs.length > 0
                    ? hasHttpRelay
                      ? 'Ready (Relay)'
                      : 'Ready (Direct)'
                    : ch.status === 'offline'
                      ? 'Offline'
                      : ch.status === 'drm_protected'
                        ? 'Restricted'
                        : activeSrvs.length > 0
                          ? 'Unchecked'
                          : 'No Stream';
                const errText = ch.lastError || activeSrvs.find((s) => s.lastError)?.lastError || '';
                return (
                  <tr key={ch.id} className="hover:bg-[#0c1630]">
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-3">
                        <ChannelLogo name={ch.name} logoUrl={ch.logoUrl} size="sm" />
                        <div>
                          <p className="font-medium text-white">{ch.name}</p>
                          <p className="text-xs text-slate-500">{ch.countryName} · {ch.categoryName}</p>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-cyan-300 tabular-nums">
                      {onlineSrvs.length}/{activeSrvs.length} live
                      {activeSrvs.length >= 2 && (
                        <span className="ml-1.5 text-[10px] text-emerald-400">Failover</span>
                      )}
                      <span className="block font-sans text-[11px] text-slate-400">
                        {!ch.isActive ? 'Pending / Disabled' : formatStatusLabel(ch.status)}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs font-medium whitespace-nowrap">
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
                      {ch.lastCheckedAt && (
                        <span className="block text-[10px] font-normal text-slate-500">
                          {new Date(ch.lastCheckedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-cyan-300 tabular-nums whitespace-nowrap">
                      {fastest?.lastLatencyMs ? `${fastest.lastLatencyMs} ms` : '—'}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-400 max-w-[200px] truncate" title={errText || undefined}>
                      {errText || <span className="text-emerald-400/80">None</span>}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {!ch.isActive && (
                        <button
                          onClick={() => void handleQuickApprove(ch)}
                          title="Approve & Publish"
                          className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs text-emerald-300 hover:bg-emerald-500/15 mr-1 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Approve
                        </button>
                      )}
                      <button
                        onClick={() => void handleToggleActive(ch)}
                        title={ch.isActive ? 'Disable (hide from Public App)' : 'Enable (show in Public App)'}
                        className={`inline-flex items-center p-1.5 rounded-lg text-xs mr-1 cursor-pointer ${
                          ch.isActive ? 'text-amber-300 hover:bg-amber-500/10' : 'text-emerald-400 hover:bg-emerald-500/10'
                        }`}
                      >
                        <Power className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => openEditModal(ch)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-cyan-300 hover:bg-cyan-500/10 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Edit
                      </button>
                      <button
                        onClick={() => void handleDelete(ch)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-rose-400 hover:bg-rose-500/10 ml-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Channel Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm overflow-y-auto p-4 flex items-start justify-center">
          <div className="w-full max-w-4xl bg-[#081022] border border-[#1a2b52] rounded-2xl my-6 overflow-hidden">
            <div className="px-6 py-4 border-b border-[#14203d] flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-white">
                {editingChannel ? `Edit Channel: ${editingChannel.name}` : 'Add New Channel'}
              </h2>
              <button
                onClick={() => setIsModalOpen(false)}
                aria-label="Close"
                className="p-1.5 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSave(e)} className="p-6 space-y-6">
              {/* Basic Details */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Channel Name *</label>
                  <input
                    required
                    maxLength={120}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g., BTV News"
                    className="w-full px-3.5 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white focus:border-cyan-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Channel Logo URL</label>
                  <input
                    maxLength={512}
                    value={logoUrl}
                    onChange={(e) => setLogoUrl(e.target.value)}
                    placeholder="https://example.com/logo.png"
                    className="w-full px-3.5 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white focus:border-cyan-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Country</label>
                  <select
                    value={countryId}
                    onChange={(e) => setCountryId(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white focus:border-cyan-500 focus:outline-none"
                  >
                    {countries.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Category</label>
                  <select
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white focus:border-cyan-500 focus:outline-none"
                  >
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Language</label>
                  <input
                    required
                    maxLength={60}
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    placeholder="Bengali / English / Hindi"
                    className="w-full px-3.5 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white focus:border-cyan-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Network / Broadcaster</label>
                  <input
                    required
                    maxLength={120}
                    value={broadcaster}
                    onChange={(e) => setBroadcaster(e.target.value)}
                    placeholder="e.g., Bangladesh Television"
                    className="w-full px-3.5 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white focus:border-cyan-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Official Website URL</label>
                  <input
                    maxLength={512}
                    value={officialWebsiteUrl}
                    onChange={(e) => setOfficialWebsiteUrl(e.target.value)}
                    placeholder="https://www.broadcaster.com/"
                    className="w-full px-3.5 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white focus:border-cyan-500 focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">Primary Format</label>
                    <select
                      value={streamFormat}
                      onChange={(e) => setStreamFormat(e.target.value as ChannelStreamFormat)}
                      className="w-full px-3 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white"
                    >
                      <option value="HLS">HLS (.m3u8)</option>
                      <option value="MP4">MP4 (.mp4)</option>
                      <option value="DASH">MPEG-DASH (.mpd)</option>
                      <option value="NONE">None / Website Only</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">Channel Status</label>
                    <select
                      value={status}
                      onChange={(e) => setStatus(e.target.value as ChannelStatus)}
                      className="w-full px-3 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white"
                    >
                      <option value="no_stream">Official Site Only</option>
                      <option value="online">Online (Verified)</option>
                      <option value="offline">Offline</option>
                      <option value="drm_protected">DRM / Protected</option>
                      <option value="error">Error</option>
                    </select>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Channel Description</label>
                <textarea
                  rows={2}
                  maxLength={1200}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white focus:border-cyan-500 focus:outline-none resize-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-6 text-sm text-slate-300">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                    className="accent-cyan-500"
                  />
                  Visible in public directory
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isFeatured}
                    onChange={(e) => setIsFeatured(e.target.checked)}
                    className="accent-cyan-500"
                  />
                  Featured on home hero
                </label>
              </div>

              {/* 5 Configurable Stream Servers */}
              <div className="space-y-3 pt-4 border-t border-[#14203d]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display font-semibold text-white">
                      Stream Servers (1–5) — Real Validation Enabled
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Only add authorized direct stream URLs. Click Validate to test HTTP status, manifests, CORS, and DRM/auth restrictions.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleLookupPublicStreams()}
                    disabled={lookingUpSources}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0d1d3d] hover:bg-[#142b57] border border-cyan-500/30 text-xs text-cyan-200 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    {lookingUpSources ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Search className="w-3.5 h-3.5" />
                    )}
                    Lookup Public Sources
                  </button>
                </div>

                {lookupMessage && (
                  <div className="rounded-lg bg-cyan-500/10 border border-cyan-500/25 px-3 py-2 text-xs text-cyan-200">
                    {lookupMessage}
                  </div>
                )}

                <div className="space-y-4">
                  {serverDrafts.map((srv) => {
                    const checkRes = slotResults[srv.serverSlot];
                    return (
                      <div
                        key={srv.serverSlot}
                        className="rounded-xl bg-[#040711] border border-[#162344] p-4 space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-3">
                            <span className="font-mono text-xs text-cyan-400 font-semibold">
                              Slot {srv.serverSlot}
                            </span>
                            <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={srv.isActive}
                                onChange={(e) =>
                                  updateServerDraft(srv.serverSlot, { isActive: e.target.checked })
                                }
                                className="accent-cyan-500"
                              />
                              Active
                            </label>
                          </div>
                          <button
                            type="button"
                            disabled={validatingSlot === srv.serverSlot || !srv.streamUrl.trim()}
                            onClick={() => void handleValidateSlot(srv)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0d1d3d] hover:bg-[#142b57] border border-cyan-500/30 text-xs text-cyan-200 disabled:opacity-45 cursor-pointer"
                          >
                            {validatingSlot === srv.serverSlot ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Radio className="w-3.5 h-3.5" />
                            )}
                            Validate Stream
                          </button>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                          <input
                            maxLength={80}
                            value={srv.serverName}
                            onChange={(e) =>
                              updateServerDraft(srv.serverSlot, { serverName: e.target.value })
                            }
                            placeholder={`Server ${srv.serverSlot}`}
                            className="md:col-span-3 px-3 py-2 rounded-lg bg-[#081022] border border-[#1a2b52] text-xs text-white"
                          />
                          <input
                            maxLength={1024}
                            value={srv.streamUrl}
                            onChange={(e) =>
                              updateServerDraft(srv.serverSlot, { streamUrl: e.target.value })
                            }
                            placeholder="https://authorized-host/live/playlist.m3u8"
                            className="md:col-span-5 px-3 py-2 rounded-lg bg-[#081022] border border-[#1a2b52] text-xs font-mono text-white"
                          />
                          <select
                            value={srv.protocol}
                            onChange={(e) =>
                              updateServerDraft(srv.serverSlot, {
                                protocol: e.target.value as StreamProtocol,
                              })
                            }
                            className="md:col-span-2 px-2.5 py-2 rounded-lg bg-[#081022] border border-[#1a2b52] text-xs text-white"
                          >
                            <option value="HLS">HLS</option>
                            <option value="MP4">MP4</option>
                            <option value="DASH">DASH</option>
                          </select>
                          <div className="md:col-span-2 flex gap-2">
                            <input
                              maxLength={32}
                              value={srv.quality}
                              onChange={(e) =>
                                updateServerDraft(srv.serverSlot, { quality: e.target.value })
                              }
                              placeholder="1080p"
                              className="w-full px-2.5 py-2 rounded-lg bg-[#081022] border border-[#1a2b52] text-xs text-white"
                            />
                            <input
                              type="number"
                              min={1}
                              max={10}
                              value={srv.priority}
                              onChange={(e) =>
                                updateServerDraft(srv.serverSlot, {
                                  priority: Number(e.target.value) || srv.serverSlot,
                                })
                              }
                              title="Priority (1 = highest)"
                              className="w-14 px-2 py-2 rounded-lg bg-[#081022] border border-[#1a2b52] text-xs font-mono text-white text-center"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                          <input
                            maxLength={256}
                            value={srv.userAgent}
                            onChange={(e) =>
                              updateServerDraft(srv.serverSlot, { userAgent: e.target.value })
                            }
                            placeholder="Optional User-Agent"
                            className="px-3 py-1.5 rounded-lg bg-[#081022] border border-[#14203d] text-xs text-slate-300"
                          />
                          <input
                            maxLength={512}
                            value={srv.referer}
                            onChange={(e) =>
                              updateServerDraft(srv.serverSlot, { referer: e.target.value })
                            }
                            placeholder="Optional Referer (https://...)"
                            className="px-3 py-1.5 rounded-lg bg-[#081022] border border-[#14203d] text-xs text-slate-300"
                          />
                          <input
                            maxLength={1024}
                            value={srv.customHeaders}
                            onChange={(e) =>
                              updateServerDraft(srv.serverSlot, { customHeaders: e.target.value })
                            }
                            placeholder='Optional HTTP Headers (Key: Value)'
                            className="px-3 py-1.5 rounded-lg bg-[#081022] border border-[#14203d] text-xs text-slate-300"
                          />
                        </div>

                        {checkRes && (
                          <div
                            className={`text-xs flex items-start gap-2 pt-1 ${
                              checkRes.valid ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {checkRes.valid ? (
                              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                            ) : (
                              <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                            )}
                            <span>{checkRes.message}</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {formError && (
                <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 p-3 text-xs text-rose-300">
                  {formError}
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#14203d]">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 text-sm text-slate-300 hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-[#040711] font-semibold text-sm cursor-pointer"
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  {saving ? 'Saving...' : 'Save Channel'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
