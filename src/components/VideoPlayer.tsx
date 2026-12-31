import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import * as dashjs from 'dashjs';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronDown,
  ExternalLink,
  Languages,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  Move,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Server,
  Settings,
  Subtitles,
  Unlock,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { PLAYER_STANDBY_IMAGE, type Channel, type StreamServer } from '../types/tv';
import { sanitizeUrlForHref } from '../lib/validators';

interface VideoPlayerProps {
  channel: Channel;
  servers: StreamServer[];
  selectedServerId: string | null;
  onSelectServer: (serverId: string) => void;
  onPrevChannel?: () => void;
  onNextChannel?: () => void;
  onBack?: () => void;
  compactEdge?: boolean;
  autoplay?: boolean;
  mutedStart?: boolean;
  autoFailover?: boolean;
  isAdmin?: boolean;
  onConfigureServers?: () => void;
  onPlaybackStart?: (serverSlot: number) => void;
  onPlaybackIssue?: (issue: { reason: 'error' | 'stall' | 'slow_start' | 'no_stream'; message: string }) => void;
  onPlaybackHealthy?: () => void;
  onAllServersFailed?: () => void;
  reloadSignal?: number;
}

interface QualityOption {
  index: number; // -1 for Auto
  label: string;
}

type FitMode = 'contain' | 'cover' | 'fill';
type SettingsTab = 'main' | 'server' | 'quality' | 'audio' | 'subtitle';

const QUALITY_STORAGE_KEY = 'ssm_tv_preferred_quality';
const SERVER_FAIL_MEMORY = new Map<string, number>();
const SERVER_FAIL_TTL_MS = 5 * 60_000;
const RELAY_SERVER_MEMORY = new Map<string, number>();
const RELAY_SERVER_TTL_MS = 30 * 60_000;

function markServerNeedsRelay(serverId: string) {
  if (RELAY_SERVER_MEMORY.size > 200) {
    const now = Date.now();
    for (const [k, exp] of RELAY_SERVER_MEMORY) {
      if (exp <= now) RELAY_SERVER_MEMORY.delete(k);
    }
  }
  RELAY_SERVER_MEMORY.set(serverId, Date.now() + RELAY_SERVER_TTL_MS);
}

function serverNeedsRelayRemembered(serverId: string): boolean {
  const exp = RELAY_SERVER_MEMORY.get(serverId);
  if (!exp) return false;
  if (exp <= Date.now()) {
    RELAY_SERVER_MEMORY.delete(serverId);
    return false;
  }
  return true;
}

function markServerFailedRecently(serverId: string) {
  if (SERVER_FAIL_MEMORY.size > 200) {
    const now = Date.now();
    for (const [k, exp] of SERVER_FAIL_MEMORY) {
      if (exp <= now) SERVER_FAIL_MEMORY.delete(k);
    }
  }
  SERVER_FAIL_MEMORY.set(serverId, Date.now() + SERVER_FAIL_TTL_MS);
}

function wasServerFailedRecently(serverId: string): boolean {
  const exp = SERVER_FAIL_MEMORY.get(serverId);
  if (!exp) return false;
  if (exp <= Date.now()) {
    SERVER_FAIL_MEMORY.delete(serverId);
    return false;
  }
  return true;
}

function readPreferredQuality(): string {
  try {
    const raw = window.localStorage.getItem(QUALITY_STORAGE_KEY);
    if (!raw || raw === 'auto') return 'auto';
    if (/^\d{3,4}$/.test(raw)) return raw;
  } catch {
    // ignore storage errors
  }
  return 'auto';
}

function savePreferredQuality(value: string): void {
  try {
    window.localStorage.setItem(QUALITY_STORAGE_KEY, value);
  } catch {
    // ignore storage errors
  }
}

function parseQualityHeight(label: string): number | null {
  const match = label.match(/^(\d{3,4})p$/i);
  return match ? Number(match[1]) : null;
}

function buildSortedQualityOptions(
  levels: Array<{ index: number; height?: number; bitrate?: number; label: string }>,
): QualityOption[] {
  const byHeight = new Map<number, { index: number; bitrate: number; label: string }>();
  const nonHeight: Array<{ index: number; bitrate: number; label: string }> = [];

  for (const lvl of levels) {
    const bitrate = lvl.bitrate || 0;
    if (lvl.height && lvl.height > 0) {
      const existing = byHeight.get(lvl.height);
      if (!existing || bitrate > existing.bitrate) {
        byHeight.set(lvl.height, { index: lvl.index, bitrate, label: `${lvl.height}p` });
      }
    } else {
      nonHeight.push({ index: lvl.index, bitrate, label: lvl.label });
    }
  }

  const sortedHeights = Array.from(byHeight.entries())
    .sort((a, b) => b[0] - a[0])
    .map(([, item]) => ({ index: item.index, label: item.label }));

  const sortedOther = nonHeight
    .sort((a, b) => b.bitrate - a.bitrate)
    .map((item) => ({ index: item.index, label: item.label }));

  return [{ index: -1, label: 'Auto' }, ...sortedHeights, ...sortedOther];
}

function findLowestLevelIndex(
  levels: Array<{ height?: number; bitrate?: number }>,
): number {
  if (levels.length === 0) return 0;
  let bestIdx = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  levels.forEach((lvl, idx) => {
    const score =
      lvl.height && lvl.height > 0
        ? lvl.height * 1_000_000 + (lvl.bitrate || 0)
        : (lvl.bitrate || Number.MAX_SAFE_INTEGER);
    if (score < bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
  });
  return bestIdx;
}

function findBestQualityIndex(opts: QualityOption[], pref: string): number {
  if (!pref || pref === 'auto') return -1;
  const target = Number(pref);
  if (!Number.isFinite(target) || target <= 0) return -1;

  const heightOpts = opts
    .filter((o) => o.index >= 0)
    .map((o) => ({ index: o.index, height: parseQualityHeight(o.label) }))
    .filter((o): o is { index: number; height: number } => o.height !== null);

  if (heightOpts.length === 0) return -1;

  const exact = heightOpts.find((o) => o.height === target);
  if (exact) return exact.index;

  // Choose closest available resolution (prefer lower/equal on ties for smoother playback)
  heightOpts.sort((a, b) => {
    const diffA = Math.abs(a.height - target);
    const diffB = Math.abs(b.height - target);
    if (diffA !== diffB) return diffA - diffB;
    return a.height - b.height;
  });
  return heightOpts[0].index;
}

function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  channel,
  servers,
  selectedServerId,
  onSelectServer,
  onBack,
  compactEdge = false,
  autoplay = false,
  mutedStart = true,
  autoFailover = true,
  isAdmin = false,
  onConfigureServers,
  onPlaybackStart,
  onPlaybackIssue,
  onPlaybackHealthy,
  onAllServersFailed,
  reloadSignal = 0,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const dashRef = useRef<dashjs.MediaPlayerClass | null>(null);
  const failedServerIdsRef = useRef<Set<string>>(new Set());
  const proxiedServerIdsRef = useRef<Set<string>>(new Set());
  const hideTimerRef = useRef<number | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(0.95);
  const [autoMutedFallback, setAutoMutedFallback] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const waitingSpinnerTimerRef = useRef<number | null>(null);
  const stallTimerRef = useRef<number | null>(null);
  const stallFailoverTimerRef = useRef<number | null>(null);
  const startupTimerRef = useRef<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isLiveStream, setIsLiveStream] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [fitMode, setFitMode] = useState<FitMode>('contain');
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [failoverNotice, setFailoverNotice] = useState<string | null>(null);

  const [qualities, setQualities] = useState<QualityOption[]>([{ index: -1, label: 'Auto' }]);
  const [selectedQuality, setSelectedQuality] = useState<number>(-1);
  const [preferredQuality, setPreferredQuality] = useState<string>(() => readPreferredQuality());
  const preferredQualityRef = useRef<string>(preferredQuality);
  const [activeLevelLabel, setActiveLevelLabel] = useState<string>('');
  const [audioTracks, setAudioTracks] = useState<QualityOption[]>([]);
  const [selectedAudio, setSelectedAudio] = useState<number>(0);
  const [subtitleTracks, setSubtitleTracks] = useState<QualityOption[]>([]);
  const [selectedSubtitle, setSelectedSubtitle] = useState<number>(-1);

  const [showSettings, setShowSettings] = useState(false);
  const [showQualityMenu, setShowQualityMenu] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('main');
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [proxyAttemptNonce, setProxyAttemptNonce] = useState(0);
  const [loadingElapsedSec, setLoadingElapsedSec] = useState(0);
  const [startupLatencyMs, setStartupLatencyMs] = useState<number | null>(null);
  const loadStartTsRef = useRef<number>(0);

  useEffect(() => {
    preferredQualityRef.current = preferredQuality;
  }, [preferredQuality]);

  // Allow parent PlayZ refresh button below the player to trigger an immediate stream reload
  useEffect(() => {
    if (reloadSignal > 0) {
      failedServerIdsRef.current.clear();
      setFailoverNotice(null);
      setErrorMessage(null);
      setReloadNonce((n) => n + 1);
    }
  }, [reloadSignal]);

  useEffect(() => {
    if (!isLoading || errorMessage) {
      setLoadingElapsedSec(0);
      return;
    }
    const startedAt = loadStartTsRef.current || Date.now();
    const timer = window.setInterval(() => {
      setLoadingElapsedSec(Number(((Date.now() - startedAt) / 1000).toFixed(1)));
    }, 500);
    return () => window.clearInterval(timer);
  }, [isLoading, errorMessage, reloadNonce, proxyAttemptNonce, selectedServerId]);

  const playableServers = useMemo(() => {
    const statusRank = (s: StreamServer) => {
      if (wasServerFailedRecently(s.id)) return 3;
      if (s.lastStatus === 'online') return 0;
      if (!s.lastStatus || s.lastStatus === 'unchecked') return 1;
      return 2;
    };
    const isDirectHttpsCors = (s: StreamServer) =>
      s.streamUrl.trim().toLowerCase().startsWith('https://') && s.corsAllowed !== false ? 0 : 1;
    return servers
      .filter((s) => s.isActive && Boolean(sanitizeUrlForHref(s.streamUrl)))
      .sort((a, b) => {
        const sr = statusRank(a) - statusRank(b);
        if (sr !== 0) return sr;
        const dr = isDirectHttpsCors(a) - isDirectHttpsCors(b);
        if (dr !== 0) return dr;
        const la = typeof a.lastLatencyMs === 'number' && a.lastLatencyMs > 0 ? a.lastLatencyMs : 99_999;
        const lb = typeof b.lastLatencyMs === 'number' && b.lastLatencyMs > 0 ? b.lastLatencyMs : 99_999;
        if (la !== lb) return la - lb;
        return (a.priority ?? a.serverSlot) - (b.priority ?? b.serverSlot) || a.serverSlot - b.serverSlot;
      });
  }, [servers]);

  const activeServer = useMemo(() => {
    if (!playableServers.length) return null;
    if (selectedServerId) {
      const found = playableServers.find((s) => s.id === selectedServerId);
      if (found) return found;
    }
    return playableServers[0];
  }, [playableServers, selectedServerId]);

  const officialSiteUrl = sanitizeUrlForHref(channel.officialWebsiteUrl);
  const hasPlayableServer = Boolean(activeServer);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleAutoHide = useCallback(() => {
    clearHideTimer();
    if (showSettings || showQualityMenu || !isPlaying || errorMessage || !hasPlayableServer) return;
    hideTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, 3500);
  }, [clearHideTimer, errorMessage, hasPlayableServer, isPlaying, showQualityMenu, showSettings]);

  const revealControls = useCallback(() => {
    setControlsVisible(true);
    scheduleAutoHide();
  }, [scheduleAutoHide]);

  useEffect(() => {
    if (isPlaying && !showSettings && !showQualityMenu && !isLocked) {
      scheduleAutoHide();
    } else if (!isPlaying) {
      clearHideTimer();
      setControlsVisible(true);
    }
    return clearHideTimer;
  }, [isPlaying, showSettings, showQualityMenu, isLocked, scheduleAutoHide, clearHideTimer]);

  const clearStallTimer = useCallback(() => {
    if (waitingSpinnerTimerRef.current !== null) {
      window.clearTimeout(waitingSpinnerTimerRef.current);
      waitingSpinnerTimerRef.current = null;
    }
    if (stallTimerRef.current !== null) {
      window.clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
    if (stallFailoverTimerRef.current !== null) {
      window.clearTimeout(stallFailoverTimerRef.current);
      stallFailoverTimerRef.current = null;
    }
  }, []);

  const clearStartupTimer = useCallback(() => {
    if (startupTimerRef.current !== null) {
      window.clearTimeout(startupTimerRef.current);
      startupTimerRef.current = null;
    }
  }, []);

  const cleanupEngines = useCallback(() => {
    clearStallTimer();
    clearStartupTimer();
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    if (dashRef.current) {
      try {
        dashRef.current.reset();
      } catch {
        // ignore dash cleanup error
      }
      dashRef.current = null;
    }
    const video = videoRef.current;
    if (video) {
      video.pause();
      if (video.hasAttribute('src')) {
        video.removeAttribute('src');
        video.load();
      }
    }
  }, []);

  const attemptFailover = useCallback(
    (failedServer: StreamServer, reason: string) => {
      failedServerIdsRef.current.add(failedServer.id);
      markServerFailedRecently(failedServer.id);
      if (autoFailover) {
        const nextServer = playableServers.find((s) => !failedServerIdsRef.current.has(s.id));
        if (nextServer) {
          setFailoverNotice(`${failedServer.serverName} failed — switching to ${nextServer.serverName}...`);
          onSelectServer(nextServer.id);
          return;
        }
      }
      setIsLoading(false);
      setIsPlaying(false);
      setIsLiveStream(false);
      setErrorMessage(reason);
      setControlsVisible(true);
      onPlaybackIssue?.({ reason: 'error', message: reason });
      onAllServersFailed?.();
    },
    [autoFailover, playableServers, onSelectServer, onPlaybackIssue, onAllServersFailed],
  );

  // Reset per-channel state
  useEffect(() => {
    failedServerIdsRef.current.clear();
    proxiedServerIdsRef.current.clear();
    setFailoverNotice(null);
    setErrorMessage(null);
    setShowSettings(false);
    setShowQualityMenu(false);
    setSettingsTab('main');
    setCurrentTime(0);
    setDuration(0);
    setControlsVisible(true);
  }, [channel.id]);

  // Attach playback engine whenever active server or reloadNonce changes
  useEffect(() => {
    cleanupEngines();
    setErrorMessage(null);
    setQualities([{ index: -1, label: 'Auto' }]);
    setSelectedQuality(-1);
    setActiveLevelLabel('');
    setAudioTracks([]);
    setSelectedAudio(0);
    setSubtitleTracks([]);
    setSelectedSubtitle(-1);
    setIsLiveStream(false);
    setCurrentTime(0);
    setDuration(0);

    const video = videoRef.current;
    if (!video || !activeServer) {
      setIsLoading(false);
      setIsPlaying(false);
      return;
    }

    const rawSafeUrl = sanitizeUrlForHref(activeServer.streamUrl);
    if (!rawSafeUrl) {
      setIsLoading(false);
      setErrorMessage('Configured server URL is invalid. Use an authorized http:// or https:// stream URL.');
      return;
    }

    const isPageHttps = typeof window !== 'undefined' && window.location.protocol === 'https:';
    const isMixedContent = isPageHttps && rawSafeUrl.toLowerCase().startsWith('http://');
    const knownNoCors = activeServer.corsAllowed === false;
    const isAlreadyProxy = rawSafeUrl.startsWith('/api/stream/proxy');
    const useRelay =
      !isAlreadyProxy &&
      (isMixedContent ||
        knownNoCors ||
        proxiedServerIdsRef.current.has(activeServer.id) ||
        serverNeedsRelayRemembered(activeServer.id));

    const buildRelayUrl = (target: string, ref?: string) => {
      const base = `/api/stream/proxy?url=${encodeURIComponent(target)}`;
      return ref && /^https?:\/\//i.test(ref) ? `${base}&ref=${encodeURIComponent(ref)}` : base;
    };
    const safeUrl = useRelay ? buildRelayUrl(rawSafeUrl, activeServer.referer) : rawSafeUrl;

    setIsLoading(true);
    loadStartTsRef.current = Date.now();
    setLoadingElapsedSec(0);
    setStartupLatencyMs(null);
    setAutoMutedFallback(false);
    const targetVolume = volume > 0 ? volume : 0.95;
    video.muted = isMuted;
    video.volume = isMuted ? 0 : targetVolume;

    const tryPlayWithSound = () => {
      if (!video) return;
      // Try unmuted first when the user hasn't manually muted
      if (!isMuted) {
        video.muted = false;
        video.volume = targetVolume;
      }
      void video.play().catch((err: unknown) => {
        const isAutoplayBlocked =
          err instanceof DOMException && err.name === 'NotAllowedError';
        if (isAutoplayBlocked && !video.muted) {
          // Browser blocked unmuted autoplay before a gesture — start muted immediately and offer 1-tap sound
          video.muted = true;
          setIsMuted(true);
          setAutoMutedFallback(true);
          void video.play().catch(() => setIsPlaying(false));
          return;
        }
        setIsPlaying(false);
      });
    };

    const handleCanPlay = () => {
      clearStartupTimer();
      setIsLoading(false);
      setFailoverNotice(null);
      if (autoplay || reloadNonce > 0 || proxyAttemptNonce > 0) {
        tryPlayWithSound();
      }
    };

    // Startup watchdog: if this server hangs for >4.5s without producing frames, retry via Relay or switch
    clearStartupTimer();
    startupTimerRef.current = window.setTimeout(() => {
      if (!video || video.readyState >= 2) return;
      if (!useRelay && !proxiedServerIdsRef.current.has(activeServer.id)) {
        proxiedServerIdsRef.current.add(activeServer.id);
        markServerNeedsRelay(activeServer.id);
        setFailoverNotice(`Trying Fast Relay for ${activeServer.serverName}...`);
        setProxyAttemptNonce((n) => n + 1);
        return;
      }
      const nextBackup = playableServers.find(
        (s) => s.id !== activeServer.id && !failedServerIdsRef.current.has(s.id),
      );
      if (autoFailover && nextBackup) {
        attemptFailover(activeServer, `${activeServer.serverName} is too slow — switching to faster server...`);
      } else {
        onPlaybackIssue?.({
          reason: 'slow_start',
          message:
            typeof navigator !== 'undefined' && navigator.onLine === false
              ? 'No internet connection detected. Check your network and retry.'
              : `${activeServer.serverName} is taking too long to respond.`,
        });
      }
    }, 4500);

    const lowerUrl = rawSafeUrl.toLowerCase();
    const isHls = activeServer.protocol === 'HLS' || lowerUrl.includes('.m3u8');
    const isDash = activeServer.protocol === 'DASH' || lowerUrl.includes('.mpd');

    // Warm up DNS/TLS for direct stream host immediately (capped to prevent head DOM bloat when zapping)
    if (!useRelay && /^https?:\/\//i.test(rawSafeUrl)) {
      try {
        const origin = new URL(rawSafeUrl).origin;
        if (origin) {
          const preconnects = Array.from(document.head.querySelectorAll('link[rel="preconnect"]'));
          if (!preconnects.some((el) => el.getAttribute('href') === origin)) {
            const managed = preconnects.filter((el) => el.getAttribute('data-ssm-preconnect') === '1');
            if (managed.length >= 8) {
              managed[0].remove();
            }
            const link = document.createElement('link');
            link.rel = 'preconnect';
            link.href = origin;
            link.crossOrigin = 'anonymous';
            link.setAttribute('data-ssm-preconnect', '1');
            document.head.appendChild(link);
          }
        }
      } catch {
        // ignore invalid URL origin
      }
    }

    if (isHls) {
      if (Hls.isSupported()) {
        let mediaRecovered = false;
        let networkRetries = 0;
        const hls = new Hls({
          enableWorker: true,
          // Fast-start + adaptive buffering config: low startup latency, smoother playback on mobile & TV
          lowLatencyMode: false,
          startLevel: 0,
          startFragPrefetch: true,
          capLevelToPlayerSize: true,
          abrEwmaDefaultEstimate: 500_000,
          abrBandWidthFactor: 0.8,
          abrBandWidthUpFactor: 0.65,
          maxBufferLength: 15,
          maxMaxBufferLength: 35,
          backBufferLength: 10,
          maxBufferHole: 0.7,
          nudgeOffset: 0.2,
          nudgeMaxRetry: 5,
          liveSyncDurationCount: 2,
          manifestLoadingTimeOut: 4000,
          manifestLoadingMaxRetry: 1,
          manifestLoadingRetryDelay: 150,
          levelLoadingTimeOut: 4000,
          levelLoadingMaxRetry: 1,
          levelLoadingRetryDelay: 150,
          fragLoadingTimeOut: 7000,
          fragLoadingMaxRetry: 2,
          fragLoadingRetryDelay: 200,
        });
        hlsRef.current = hls;
        hls.loadSource(safeUrl);
        hls.attachMedia(video);

        hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
          setFailoverNotice(null);
          const opts = buildSortedQualityOptions(
            data.levels.map((lvl, idx) => ({
              index: idx,
              height: lvl.height,
              bitrate: lvl.bitrate,
              label: lvl.height ? `${lvl.height}p` : `${Math.round((lvl.bitrate || 0) / 1000)}k`,
            })),
          );
          setQualities(opts);

          const bestIdx = findBestQualityIndex(opts, preferredQualityRef.current);
          if (bestIdx >= 0) {
            hls.startLevel = bestIdx;
            hls.currentLevel = bestIdx;
            setSelectedQuality(bestIdx);
            const chosen = data.levels[bestIdx];
            if (chosen) {
              setActiveLevelLabel(
                chosen.height ? `${chosen.height}p` : `${Math.round((chosen.bitrate || 0) / 1000)}k`,
              );
            }
          } else {
            // Auto mode: force lightest/fastest quality for the first frame, then adapt upward automatically
            const lowestIdx = findLowestLevelIndex(data.levels);
            hls.startLevel = lowestIdx;
            hls.loadLevel = lowestIdx;
            hls.currentLevel = -1;
            setSelectedQuality(-1);
            const initial = data.levels[lowestIdx];
            if (initial) {
              setActiveLevelLabel(
                initial.height ? `${initial.height}p` : `${Math.round((initial.bitrate || 0) / 1000)}k`,
              );
            }
          }
          if (hls.audioTracks?.length) {
            setAudioTracks(
              hls.audioTracks.map((t, idx) => ({
                index: idx,
                label: t.name || t.lang || `Audio ${idx + 1}`,
              })),
            );
            setSelectedAudio(hls.audioTrack >= 0 ? hls.audioTrack : 0);
          }
          if (hls.subtitleTracks?.length) {
            setSubtitleTracks([
              { index: -1, label: 'Off' },
              ...hls.subtitleTracks.map((t, idx) => ({
                index: idx,
                label: t.name || t.lang || `CC ${idx + 1}`,
              })),
            ]);
            setSelectedSubtitle(hls.subtitleTrack);
          }
          if (autoplay || reloadNonce > 0 || proxyAttemptNonce > 0) {
            tryPlayWithSound();
          }
        });

        hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => {
          if (hls.audioTracks?.length) {
            setAudioTracks(
              hls.audioTracks.map((t, idx) => ({
                index: idx,
                label: t.name || t.lang || `Audio ${idx + 1}`,
              })),
            );
          }
        });

        hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => {
          if (hls.subtitleTracks?.length) {
            setSubtitleTracks([
              { index: -1, label: 'Off' },
              ...hls.subtitleTracks.map((t, idx) => ({
                index: idx,
                label: t.name || t.lang || `CC ${idx + 1}`,
              })),
            ]);
          }
        });

        hls.on(Hls.Events.LEVEL_SWITCHED, (_evt, data) => {
          const lvl = hls.levels?.[data.level];
          if (lvl) {
            setActiveLevelLabel(
              lvl.height ? `${lvl.height}p` : `${Math.round((lvl.bitrate || 0) / 1000)}k`,
            );
          }
        });

        hls.on(Hls.Events.LEVEL_LOADED, (_evt, data) => {
          setIsLiveStream(Boolean(data.details?.live));
        });

        hls.on(Hls.Events.ERROR, (_evt, data) => {
          if (data.fatal) {
            const httpCode = data.response?.code;
            const isPermanentHttp = httpCode === 403 || httpCode === 404 || httpCode === 410 || httpCode === 451;

            // Instant Fast Relay fallback on direct CORS/network block (HTTP 0 / fetch error)
            if (
              data.type === Hls.ErrorTypes.NETWORK_ERROR &&
              !isPermanentHttp &&
              !useRelay &&
              !proxiedServerIdsRef.current.has(activeServer.id)
            ) {
              proxiedServerIdsRef.current.add(activeServer.id);
              markServerNeedsRelay(activeServer.id);
              hls.destroy();
              hlsRef.current = null;
              setFailoverNotice(`Switching ${activeServer.serverName} to Fast Relay...`);
              setProxyAttemptNonce((n) => n + 1);
              return;
            }

            if (data.type === Hls.ErrorTypes.NETWORK_ERROR && !isPermanentHttp && networkRetries < 1) {
              networkRetries += 1;
              window.setTimeout(() => {
                if (hlsRef.current === hls) {
                  try {
                    hls.startLoad();
                  } catch {
                    // ignore
                  }
                }
              }, 250);
              return;
            }
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !mediaRecovered) {
              mediaRecovered = true;
              try {
                hls.recoverMediaError();
                return;
              } catch {
                // fall through to failover
              }
            }
            const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
            const msg = isOffline
              ? 'No internet connection. Please check your Wi-Fi or mobile data and tap Retry.'
              : httpCode === 404 || httpCode === 410
                ? `Stream offline or URL expired (HTTP ${httpCode}). Try a backup server or another channel.`
                : httpCode === 403 || httpCode === 401
                  ? `Access blocked or geo-restricted by broadcaster (HTTP ${httpCode}).`
                  : httpCode === 429
                    ? 'Broadcaster server is busy (HTTP 429). Wait a moment and tap Retry.'
                    : data.type === Hls.ErrorTypes.NETWORK_ERROR
                      ? `Network connection failed${httpCode ? ` (HTTP ${httpCode})` : ''}. The stream may be offline or unreachable right now.`
                      : data.type === Hls.ErrorTypes.MEDIA_ERROR
                        ? 'Video decoding error on this stream. Tap Retry or switch server.'
                        : 'Playback error on this server. Tap Retry or try the next server.';
            hls.destroy();
            hlsRef.current = null;
            attemptFailover(activeServer, msg);
          }
        });
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = safeUrl;
        video.addEventListener('canplay', handleCanPlay, { once: true });
        video.addEventListener(
          'error',
          () => attemptFailover(activeServer, 'Unable to play HLS stream on this browser.'),
          { once: true },
        );
      } else {
        setIsLoading(false);
        setErrorMessage('This browser does not support HLS playback.');
      }
    } else if (isDash) {
      try {
        const player = dashjs.MediaPlayer().create();
        dashRef.current = player;
        try {
          player.updateSettings({
            streaming: {
              buffer: {
                fastSwitchEnabled: true,
                bufferTimeAtTopQuality: 10,
                bufferTimeAtTopQualityLongForm: 15,
              },
              abr: {
                initialBitrate: { video: 400 },
              },
            },
          });
        } catch {
          // ignore optional dash settings
        }
        player.initialize(video, safeUrl, autoplay || reloadNonce > 0);
        player.on(dashjs.MediaPlayer.events.STREAM_INITIALIZED, () => {
          setIsLoading(false);
          setFailoverNotice(null);
          try {
            const reps = player.getRepresentationsByType('video') || [];
            const opts = buildSortedQualityOptions(
              reps.map((rep, idx) => ({
                index: idx,
                height: rep.height,
                bitrate: rep.bandwidth,
                label: rep.height ? `${rep.height}p` : `Track ${idx + 1}`,
              })),
            );
            setQualities(opts);
            const bestIdx = findBestQualityIndex(opts, preferredQualityRef.current);
            if (bestIdx >= 0) {
              const curSettings = player.getSettings();
              player.updateSettings({
                ...curSettings,
                streaming: {
                  ...curSettings.streaming,
                  abr: {
                    ...curSettings.streaming?.abr,
                    autoSwitchBitrate: { video: false },
                  },
                },
              });
              const chosen = reps[bestIdx];
              if (chosen) {
                player.setRepresentationForTypeByIndex('video', chosen.index);
                setSelectedQuality(bestIdx);
                setActiveLevelLabel(chosen.height ? `${chosen.height}p` : `Track ${bestIdx + 1}`);
              }
            } else {
              setSelectedQuality(-1);
            }
            setIsLiveStream(Boolean(player.isDynamic()));
            const aTracks = player.getTracksFor('audio') || [];
            if (aTracks.length > 0) {
              setAudioTracks(
                aTracks.map((t, idx) => ({
                  index: idx,
                  label: t.lang || `Audio ${idx + 1}`,
                })),
              );
            }
            const tTracks = player.getTracksFor('text') || [];
            if (tTracks.length > 0) {
              setSubtitleTracks([
                { index: -1, label: 'Off' },
                ...tTracks.map((t, idx) => ({
                  index: idx,
                  label: t.lang || `CC ${idx + 1}`,
                })),
              ]);
            }
          } catch {
            // ignore optional metadata errors
          }
        });
        player.on(dashjs.MediaPlayer.events.ERROR, () => {
          attemptFailover(
            activeServer,
            'MPEG-DASH stream failed to load. It may be offline, DRM-protected, or restricted by CORS.',
          );
        });
      } catch {
        attemptFailover(activeServer, 'Failed to initialize MPEG-DASH playback engine.');
      }
    } else {
      video.src = safeUrl;
      video.addEventListener('canplay', handleCanPlay, { once: true });
      video.addEventListener(
        'error',
        () => {
          if (!useRelay && !proxiedServerIdsRef.current.has(activeServer.id)) {
            proxiedServerIdsRef.current.add(activeServer.id);
            setFailoverNotice(`Switching ${activeServer.serverName} to Fast Relay...`);
            setProxyAttemptNonce((n) => n + 1);
            return;
          }
          attemptFailover(activeServer, 'MP4 stream could not be loaded or is offline.');
        },
        { once: true },
      );
    }

    return cleanupEngines;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeServer?.id, activeServer?.streamUrl, activeServer?.protocol, reloadNonce, proxyAttemptNonce]);

  // Fullscreen listener
  useEffect(() => {
    const onFsChange = () => {
      const active = document.fullscreenElement === containerRef.current;
      setIsFullscreen(active);
      if (!active && 'orientation' in screen) {
        try {
          (screen.orientation as ScreenOrientation & { unlock?: () => void }).unlock?.();
        } catch {
          // ignore unsupported unlock
        }
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Smart TV remote / keyboard shortcuts (arrows, space, M mute, F fullscreen, Escape back)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }
      const video = videoRef.current;
      if (!video) return;

      if (e.key === 'Escape') {
        if (showQualityMenu || showSettings) {
          setShowQualityMenu(false);
          setShowSettings(false);
          e.preventDefault();
          return;
        }
        if (document.fullscreenElement) {
          void document.exitFullscreen();
          e.preventDefault();
        }
        return;
      }

      if (isLocked) return;

      if (e.key === ' ' || e.key === 'MediaPlayPause') {
        e.preventDefault();
        if (video.paused) {
          void video.play().catch(() => {});
        } else {
          video.pause();
        }
        revealControls();
      } else if (e.key === 'ArrowRight') {
        if (tag !== 'button' && tag !== 'a') {
          try {
            const targetTime = Math.max(0, video.currentTime + 10);
            const maxTime =
              Number.isFinite(video.duration) && video.duration > 0 ? video.duration : targetTime;
            video.currentTime = Math.min(targetTime, maxTime);
          } catch {
            // ignore live edge seek
          }
          revealControls();
        }
      } else if (e.key === 'ArrowLeft') {
        if (tag !== 'button' && tag !== 'a') {
          try {
            video.currentTime = Math.max(0, video.currentTime - 10);
          } catch {
            // ignore live edge seek
          }
          revealControls();
        }
      } else if (e.key === 'ArrowUp' && tag !== 'button' && tag !== 'a') {
        e.preventDefault();
        const nextVol = Math.min(1, Number((video.volume + 0.1).toFixed(2)));
        video.volume = nextVol;
        video.muted = false;
        setVolume(nextVol);
        setIsMuted(false);
        setAutoMutedFallback(false);
        revealControls();
      } else if (e.key === 'ArrowDown' && tag !== 'button' && tag !== 'a') {
        e.preventDefault();
        const nextVol = Math.max(0, Number((video.volume - 0.1).toFixed(2)));
        video.volume = nextVol;
        setVolume(nextVol);
        if (nextVol === 0) {
          video.muted = true;
          setIsMuted(true);
        }
        revealControls();
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        const nextMuted = !video.muted;
        video.muted = nextMuted;
        setIsMuted(nextMuted);
        if (!nextMuted) {
          setAutoMutedFallback(false);
          if (video.volume === 0) {
            video.volume = 0.95;
            setVolume(0.95);
          }
        }
        revealControls();
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        const el = containerRef.current;
        if (el) {
          if (!document.fullscreenElement) {
            void el.requestFullscreen().catch(() => {});
          } else {
            void document.exitFullscreen().catch(() => {});
          }
        }
        revealControls();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isLocked, revealControls, showQualityMenu, showSettings]);

  const togglePlay = async () => {
    const video = videoRef.current;
    if (!video || !activeServer) return;
    if (video.paused) {
      try {
        await video.play();
        setIsPlaying(true);
        onPlaybackStart?.(activeServer.serverSlot);
        scheduleAutoHide();
      } catch {
        setErrorMessage('Playback was blocked or the stream is not ready. Tap Retry to try again.');
      }
    } else {
      video.pause();
      setIsPlaying(false);
      setControlsVisible(true);
      clearHideTimer();
    }
  };

  const seekBy = (deltaSec: number) => {
    const video = videoRef.current;
    if (!video || !hasPlayableServer) return;
    try {
      const target = Math.max(0, video.currentTime + deltaSec);
      const maxTime = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : target;
      video.currentTime = Math.min(target, maxTime);
      revealControls();
    } catch {
      // ignore unseekable live edge
    }
  };

  const handleSeekBar = (val: number) => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return;
    video.currentTime = val;
    setCurrentTime(val);
    revealControls();
  };

  const cycleFitMode = () => {
    setFitMode((prev) => (prev === 'contain' ? 'cover' : prev === 'cover' ? 'fill' : 'contain'));
    revealControls();
  };

  const toggleMute = () => {
    const video = videoRef.current;
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    if (!nextMuted) setAutoMutedFallback(false);
    if (video) {
      video.muted = nextMuted;
      if (!nextMuted && volume === 0) {
        setVolume(0.95);
        video.volume = 0.95;
      }
    }
    revealControls();
  };

  const toggleFullscreen = async () => {
    const el = containerRef.current;
    if (!el) return;
    try {
      if (!document.fullscreenElement) {
        await el.requestFullscreen();
        if ('orientation' in screen) {
          try {
            const ori = screen.orientation as ScreenOrientation & { lock?: (mode: string) => Promise<void> };
            await ori.lock?.('landscape');
          } catch {
            // desktop / unsupported orientation lock
          }
        }
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // ignore if fullscreen disallowed
    }
    revealControls();
  };

  const togglePiP = async () => {
    const video = videoRef.current;
    if (!video || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await video.requestPictureInPicture();
      }
    } catch {
      // ignore unsupported PiP state
    }
  };

  const handleBackAction = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
      return;
    }
    onBack?.();
  };

  const handleQualityChange = (idx: number) => {
    setSelectedQuality(idx);
    setShowSettings(false);
    setShowQualityMenu(false);
    setSettingsTab('main');

    const chosenOpt = qualities.find((q) => q.index === idx);
    if (idx === -1) {
      setPreferredQuality('auto');
      preferredQualityRef.current = 'auto';
      savePreferredQuality('auto');
    } else if (chosenOpt) {
      const h = parseQualityHeight(chosenOpt.label);
      if (h !== null) {
        const nextPref = String(h);
        setPreferredQuality(nextPref);
        preferredQualityRef.current = nextPref;
        savePreferredQuality(nextPref);
      }
      setActiveLevelLabel(chosenOpt.label);
    }

    if (hlsRef.current) {
      hlsRef.current.currentLevel = idx;
      if (idx === -1) {
        hlsRef.current.nextLevel = -1;
      }
    }
    if (dashRef.current) {
      try {
        const settings = dashRef.current.getSettings();
        dashRef.current.updateSettings({
          ...settings,
          streaming: {
            ...settings.streaming,
            abr: {
              ...settings.streaming?.abr,
              autoSwitchBitrate: { video: idx === -1 },
            },
          },
        });
        if (idx >= 0) {
          const reps = dashRef.current.getRepresentationsByType('video') || [];
          const chosen = reps[idx];
          if (chosen) dashRef.current.setRepresentationForTypeByIndex('video', chosen.index);
        }
      } catch {
        // ignore dash ABR toggle error
      }
    }
    revealControls();
  };

  // Allow AI Playback Doctor to trigger immediate fast low-quality mode in one tap
  useEffect(() => {
    const onForceLow = () => {
      const hls = hlsRef.current;
      if (hls && hls.levels && hls.levels.length > 0) {
        const lowestIdx = findLowestLevelIndex(hls.levels);
        hls.nextLevel = lowestIdx;
        hls.currentLevel = lowestIdx;
        setSelectedQuality(lowestIdx);
        const chosen = hls.levels[lowestIdx];
        if (chosen) {
          setActiveLevelLabel(
            chosen.height ? `${chosen.height}p` : `${Math.round((chosen.bitrate || 0) / 1000)}k`,
          );
        }
      } else {
        setPreferredQuality('auto');
        preferredQualityRef.current = 'auto';
        savePreferredQuality('auto');
        setSelectedQuality(-1);
        if (hls) {
          hls.currentLevel = -1;
          hls.nextLevel = -1;
        }
      }
    };
    window.addEventListener('ssm-force-low-quality', onForceLow);
    return () => window.removeEventListener('ssm-force-low-quality', onForceLow);
  }, []);

  const handleAudioChange = (idx: number) => {
    setSelectedAudio(idx);
    setShowSettings(false);
    setSettingsTab('main');
    if (hlsRef.current) hlsRef.current.audioTrack = idx;
    if (dashRef.current) {
      try {
        const tracks = dashRef.current.getTracksFor('audio') || [];
        if (tracks[idx]) dashRef.current.setCurrentTrack(tracks[idx]);
      } catch {
        // ignore
      }
    }
  };

  const handleSubtitleChange = (idx: number) => {
    setSelectedSubtitle(idx);
    setShowSettings(false);
    setSettingsTab('main');
    if (hlsRef.current) hlsRef.current.subtitleTrack = idx;
    if (dashRef.current) {
      try {
        dashRef.current.setTextTrack(idx);
      } catch {
        // ignore
      }
    }
  };

  const handleRetry = () => {
    failedServerIdsRef.current.clear();
    setFailoverNotice(null);
    setErrorMessage(null);
    setReloadNonce((n) => n + 1);
  };

  const handleSurfaceTap = () => {
    if (isLocked) return;
    // If browser auto-muted playback before gesture, unmute immediately on first tap
    if (autoMutedFallback && isMuted && videoRef.current) {
      videoRef.current.muted = false;
      videoRef.current.volume = volume > 0 ? volume : 0.95;
      setIsMuted(false);
      setAutoMutedFallback(false);
      revealControls();
      return;
    }
    setShowSettings(false);
    setShowQualityMenu(false);
    if (controlsVisible && isPlaying) {
      setControlsVisible(false);
      clearHideTimer();
    } else {
      revealControls();
    }
  };

  const fitClass =
    fitMode === 'cover'
      ? 'object-cover'
      : fitMode === 'fill'
        ? 'object-fill'
        : 'object-contain';

  const isSeekable = !isLiveStream && Number.isFinite(duration) && duration > 0;
  const showOverlay =
    !isLocked && (controlsVisible || !isPlaying || showSettings || showQualityMenu || Boolean(errorMessage));
  const currentQualityLabel = qualities.find((q) => q.index === selectedQuality)?.label || 'Auto';
  const qualityChipLabel =
    selectedQuality === -1 && activeLevelLabel ? `Auto · ${activeLevelLabel}` : currentQualityLabel;

  return (
    <div
      ref={containerRef}
      onMouseMove={() => {
        if (!isLocked) revealControls();
      }}
      className={`relative w-full bg-black overflow-hidden select-none flex items-center justify-center ${
        isFullscreen
          ? 'rounded-none border-0 w-screen h-screen'
          : compactEdge
            ? 'rounded-none sm:rounded-xl border-b sm:border border-[#202738] aspect-[16/9]'
            : 'rounded-xl border border-[#202738] aspect-[16/9]'
      }`}
    >
      <div
        className={`relative overflow-hidden bg-black ${
          isFullscreen
            ? fitMode === 'contain'
              ? 'w-full h-full max-w-[calc(100vh*16/9)] max-h-[calc(100vw*9/16)] aspect-[16/9]'
              : 'w-full h-full'
            : 'w-full h-full aspect-[16/9]'
        }`}
      >
        {/* Standby studio background (hidden while video plays) */}
        <img
          src={PLAYER_STANDBY_IMAGE}
          alt=""
          aria-hidden="true"
          className={`absolute inset-0 w-full h-full object-cover pointer-events-none transition-opacity duration-200 ${
            hasPlayableServer && isPlaying && !errorMessage ? 'opacity-0' : 'opacity-75'
          }`}
        />

        {/* Video Element */}
        <video
          ref={videoRef}
          playsInline
          preload="auto"
          muted={isMuted}
          onLoadedData={() => {
            clearStartupTimer();
            setIsLoading(false);
          }}
          onPlay={() => {
            setIsPlaying(true);
            clearStallTimer();
            if (activeServer) onPlaybackStart?.(activeServer.serverSlot);
          }}
          onPause={() => {
            setIsPlaying(false);
            clearStallTimer();
          }}
          onWaiting={() => {
            clearStallTimer();
            // Debounce mid-playback spinner by 350ms so micro-buffers never flash an unnecessary loading screen
            waitingSpinnerTimerRef.current = window.setTimeout(() => {
              setIsLoading(true);
            }, 350);
            stallTimerRef.current = window.setTimeout(() => {
              if (hlsRef.current) {
                try {
                  hlsRef.current.startLoad();
                } catch {
                  // ignore
                }
              }
            }, 2500);
            stallFailoverTimerRef.current = window.setTimeout(() => {
              if (!activeServer) return;
              const nextBackup = playableServers.find(
                (s) => s.id !== activeServer.id && !failedServerIdsRef.current.has(s.id),
              );
              if (autoFailover && nextBackup) {
                attemptFailover(activeServer, `${activeServer.serverName} stalled — switching to backup server...`);
              } else {
                onPlaybackIssue?.({
                  reason: 'stall',
                  message: `${activeServer.serverName} stalled / buffering for over 7s.`,
                });
              }
            }, 7500);
          }}
          onPlaying={() => {
            clearStartupTimer();
            setIsLoading(false);
            clearStallTimer();
            if (activeServer) {
              SERVER_FAIL_MEMORY.delete(activeServer.id);
            }
            if (loadStartTsRef.current > 0) {
              setStartupLatencyMs(Math.max(1, Date.now() - loadStartTsRef.current));
            }
            onPlaybackHealthy?.();
          }}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onDurationChange={(e) => {
            const d = e.currentTarget.duration;
            setDuration(Number.isFinite(d) ? d : 0);
          }}
          onClick={handleSurfaceTap}
          className={`relative z-10 w-full h-full cursor-pointer transition-opacity duration-200 ${fitClass} ${
            hasPlayableServer && !errorMessage ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        />

        {/* One-tap unmute chip if browser blocked automatic unmuted playback */}
        {autoMutedFallback && isMuted && isPlaying && !isLocked && (
          <button
            onClick={() => {
              const video = videoRef.current;
              if (video) {
                video.muted = false;
                video.volume = volume > 0 ? volume : 0.95;
              }
              setIsMuted(false);
              setAutoMutedFallback(false);
              revealControls();
            }}
            className="absolute top-3 left-1/2 -translate-x-1/2 z-30 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#06b6d4] hover:bg-[#22d3ee] text-[#040711] text-xs font-bold shadow-lg cursor-pointer"
          >
            <Volume2 className="w-3.5 h-3.5" />
            Tap for Sound
          </button>
        )}
      </div>

      {/* Screen Lock Unlock Pill (only visible when locked) */}
      {isLocked && (
        <button
          onClick={() => {
            setIsLocked(false);
            revealControls();
          }}
          aria-label="Unlock screen controls"
          title="Unlock controls"
          className="absolute top-3.5 right-3.5 z-40 w-10 h-10 rounded-full bg-black/70 border border-white/25 text-white flex items-center justify-center backdrop-blur-sm cursor-pointer"
        >
          <Lock className="w-4.5 h-4.5" />
        </button>
      )}

      {/* Top Overlay Bar: Back + Channel Name | Mute + Lock */}
      <div
        className={`absolute top-0 left-0 right-0 px-3 sm:px-4 pt-2.5 pb-6 flex items-center justify-between gap-3 bg-gradient-to-b from-black/85 via-black/40 to-transparent transition-opacity duration-200 ${
          showQualityMenu ? 'z-50' : 'z-20'
        } ${
          showOverlay ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          {onBack && (
            <button
              onClick={handleBackAction}
              aria-label="Back"
              title="Back"
              className="w-9 h-9 rounded-full flex items-center justify-center text-white hover:bg-white/15 transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}
          <span className="text-sm sm:text-base font-medium text-white truncate drop-shadow">
            {channel.name}
          </span>
          {isPlaying && isLiveStream && !errorMessage && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-semibold tracking-wide shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
              LIVE
            </span>
          )}
        </div>

        <div className="relative flex items-center gap-1 shrink-0">
          {failoverNotice && (
            <span className="hidden sm:inline text-[11px] text-amber-300 bg-black/70 px-2.5 py-1 rounded-md mr-1">
              {failoverNotice}
            </span>
          )}
          {hasPlayableServer && !errorMessage && (
            <div className="relative">
              <button
                onClick={() => {
                  setShowQualityMenu((v) => !v);
                  setShowSettings(false);
                  clearHideTimer();
                }}
                aria-label="Video Quality"
                title="Change video quality"
                className={`h-8 px-2.5 rounded-full border text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                  showQualityMenu
                    ? 'bg-cyan-500 border-cyan-400 text-[#040711]'
                    : 'bg-black/55 hover:bg-black/80 border-white/25 text-white'
                }`}
              >
                <span className="sm:hidden">{currentQualityLabel}</span>
                <span className="hidden sm:inline">{qualityChipLabel}</span>
                <ChevronDown className="w-3 h-3 shrink-0" />
              </button>

              {showQualityMenu && (
                <div className="absolute right-0 mt-1.5 w-44 max-h-44 overflow-y-auto rounded-xl bg-[#081022]/96 backdrop-blur-md border border-[#1d305c] p-1.5 shadow-2xl text-xs text-slate-100 z-50">
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400 border-b border-[#142240] mb-1">
                    Video Quality
                  </div>
                  {qualities.map((q) => {
                    const isSelected = selectedQuality === q.index;
                    return (
                      <button
                        key={q.index}
                        onClick={() => handleQualityChange(q.index)}
                        className={`w-full px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-cyan-500/20 text-cyan-300'
                            : 'hover:bg-white/10 text-slate-100'
                        }`}
                      >
                        <div className="flex flex-col leading-tight">
                          <span className="font-semibold font-mono">{q.label}</span>
                          {q.index === -1 && (
                            <span className="text-[10px] text-slate-400 font-sans">
                              Fast · adjusts to net
                            </span>
                          )}
                        </div>
                        {isSelected && <Check className="w-3.5 h-3.5 text-cyan-400 shrink-0" />}
                      </button>
                    );
                  })}
                  {qualities.length <= 1 && (
                    <p className="px-2.5 py-1.5 text-[10px] text-slate-400 leading-snug border-t border-[#142240] mt-1">
                      This channel provides a single broadcast quality.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
          <button
            onClick={toggleMute}
            aria-label={isMuted ? 'Unmute' : 'Mute'}
            title={isMuted ? 'Unmute' : 'Mute'}
            className="w-9 h-9 rounded-full flex items-center justify-center text-white hover:bg-white/15 transition-colors cursor-pointer"
          >
            {isMuted || volume === 0 ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
          </button>
          <button
            onClick={() => {
              setIsLocked(true);
              setShowSettings(false);
              setShowQualityMenu(false);
            }}
            aria-label="Lock player controls"
            title="Lock screen"
            className="w-9 h-9 rounded-full flex items-center justify-center text-white hover:bg-white/15 transition-colors cursor-pointer"
          >
            <Unlock className="w-4.5 h-4.5" />
          </button>
        </div>
      </div>

      {/* Smart Loading Overlay (never stuck silently; offers instant switch after 2.5s) */}
      {isLoading && hasPlayableServer && !errorMessage && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#040711]/55 backdrop-blur-[2px] p-4 text-center">
          <div className="flex flex-col items-center gap-2 pointer-events-none">
            <div className="relative">
              <Loader2 className="w-10 h-10 text-cyan-400 animate-spin" />
              <span className="absolute inset-0 flex items-center justify-center text-[9px] font-mono font-bold text-white tabular-nums">
                {loadingElapsedSec > 0 ? `${loadingElapsedSec.toFixed(0)}s` : ''}
              </span>
            </div>
            <p className="text-xs sm:text-sm font-semibold text-white">
              {failoverNotice || `Connecting to ${activeServer?.serverName}...`}
            </p>
            <p className="text-[11px] text-slate-300 font-mono">
              {activeServer?.streamUrl.toLowerCase().startsWith('http://') || activeServer?.corsAllowed === false
                ? 'Fast Relay Mode'
                : 'Direct Adaptive Stream'}
              {loadingElapsedSec > 0 ? ` · ${loadingElapsedSec.toFixed(1)}s` : ''}
            </p>
          </div>
          {loadingElapsedSec >= 2.5 && (
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2 pointer-events-auto">
              {playableServers.some((s) => s.id !== activeServer?.id && !failedServerIdsRef.current.has(s.id)) && (
                <button
                  onClick={() => {
                    if (!activeServer) return;
                    const next = playableServers.find(
                      (s) => s.id !== activeServer.id && !failedServerIdsRef.current.has(s.id),
                    );
                    if (next) {
                      failedServerIdsRef.current.add(activeServer.id);
                      onSelectServer(next.id);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#040711] text-xs font-semibold cursor-pointer"
                >
                  <Server className="w-3.5 h-3.5" />
                  Switch Server
                </button>
              )}
              <button
                onClick={handleRetry}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0f1d3a] hover:bg-[#172c56] border border-white/20 text-slate-100 text-xs font-medium cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry
              </button>
            </div>
          )}
        </div>
      )}

      {/* No Configured Direct Stream State (Honest Broadcaster Notice) */}
      {!hasPlayableServer && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center p-5 text-center bg-gradient-to-t from-[#040711]/95 via-[#060c1d]/80 to-[#040711]/70">
          <div className="max-w-md space-y-2.5">
            <h2 className="font-display text-lg sm:text-2xl font-semibold text-white">
              {channel.name}
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              No authorized direct stream URL is active for this channel yet. Tap another channel below or open the official broadcaster site.
            </p>
            <div className="pt-1.5 flex flex-wrap items-center justify-center gap-2.5">
              {officialSiteUrl && (
                <a
                  href={officialSiteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#040711] font-semibold text-xs sm:text-sm transition-colors whitespace-nowrap"
                >
                  Open Official Site
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
              {isAdmin && onConfigureServers && (
                <button
                  onClick={onConfigureServers}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0d1d3d] hover:bg-[#142b57] border border-cyan-500/30 text-cyan-200 font-medium text-xs sm:text-sm transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Server className="w-3.5 h-3.5" />
                  Add Server
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Real Playback Error Overlay */}
      {hasPlayableServer && errorMessage && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center p-5 text-center bg-[#040711]/92">
          <div className="max-w-md space-y-2.5">
            <div className="w-10 h-10 mx-auto rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400">
              <AlertCircle className="w-5 h-5" />
            </div>
            <h3 className="font-display text-base sm:text-lg font-semibold text-white">Stream Playback Error</h3>
            <p className="text-xs text-slate-300 leading-relaxed">{errorMessage}</p>
            <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
              <button
                onClick={handleRetry}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#040711] font-semibold text-xs cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry
              </button>
              {playableServers.length > 1 && (
                <button
                  onClick={() => {
                    const next = playableServers.find((s) => s.id !== activeServer?.id);
                    if (next) {
                      failedServerIdsRef.current.clear();
                      setErrorMessage(null);
                      onSelectServer(next.id);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 font-semibold text-xs cursor-pointer"
                >
                  <Server className="w-3.5 h-3.5" />
                  Try Next Server
                </button>
              )}
              {officialSiteUrl && (
                <a
                  href={officialSiteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0f1d3a] hover:bg-[#172c56] border border-[#243966] text-slate-200 font-medium text-xs"
                >
                  Official Site
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Optional Live Stream Diagnostics Overlay */}
      {showDiagnostics && hasPlayableServer && !isLocked && (
        <div className="absolute top-14 left-3 z-30 w-60 rounded-xl bg-[#060c1d]/95 border border-cyan-500/35 p-3 text-[11px] font-mono text-slate-200 space-y-1 shadow-2xl">
          <p className="text-cyan-300 font-semibold mb-1">Stream Diagnostics</p>
          <p>Server: {activeServer?.serverName} (Slot {activeServer?.serverSlot})</p>
          <p>Protocol: {activeServer?.protocol}</p>
          <p>Aspect: {fitMode.toUpperCase()} (16:9 default)</p>
          <p>Quality: {qualityChipLabel}</p>
          {startupLatencyMs !== null && <p>Start Time: {startupLatencyMs} ms</p>}
          {typeof activeServer?.lastHttpCode === 'number' && <p>HTTP: {activeServer.lastHttpCode}</p>}
          {typeof activeServer?.lastLatencyMs === 'number' && <p>Probe Latency: {activeServer.lastLatencyMs} ms</p>}
        </div>
      )}

      {/* Unified Settings Popup (Server / Quality / Audio / Subtitles / Diagnostics) */}
      {showSettings && !isLocked && hasPlayableServer && (
        <div className="absolute bottom-20 right-3 sm:right-6 z-40 w-56 rounded-xl bg-[#081022]/96 backdrop-blur-md border border-[#1d305c] p-1.5 shadow-2xl text-xs text-slate-100">
          {settingsTab === 'main' && (
            <div className="space-y-0.5">
              <button
                onClick={() => setSettingsTab('server')}
                className="w-full px-3 py-2 rounded-lg hover:bg-white/10 flex items-center justify-between cursor-pointer"
              >
                <span className="flex items-center gap-2"><Server className="w-3.5 h-3.5 text-cyan-400" /> Server</span>
                <span className="text-slate-400 truncate max-w-20">{activeServer?.serverName}</span>
              </button>
              <button
                onClick={() => setSettingsTab('quality')}
                className="w-full px-3 py-2 rounded-lg hover:bg-white/10 flex items-center justify-between cursor-pointer"
              >
                <span className="flex items-center gap-2"><Settings className="w-3.5 h-3.5 text-cyan-400" /> Quality</span>
                <span className="font-mono text-slate-400">{currentQualityLabel}</span>
              </button>
              {audioTracks.length > 1 && (
                <button
                  onClick={() => setSettingsTab('audio')}
                  className="w-full px-3 py-2 rounded-lg hover:bg-white/10 flex items-center justify-between cursor-pointer"
                >
                  <span className="flex items-center gap-2"><Languages className="w-3.5 h-3.5 text-cyan-400" /> Audio</span>
                  <span className="text-slate-400 truncate max-w-20">{audioTracks.find((t) => t.index === selectedAudio)?.label}</span>
                </button>
              )}
              {subtitleTracks.length > 1 && (
                <button
                  onClick={() => setSettingsTab('subtitle')}
                  className="w-full px-3 py-2 rounded-lg hover:bg-white/10 flex items-center justify-between cursor-pointer"
                >
                  <span className="flex items-center gap-2"><Subtitles className="w-3.5 h-3.5 text-cyan-400" /> Subtitles</span>
                  <span className="text-slate-400 truncate max-w-20">{subtitleTracks.find((t) => t.index === selectedSubtitle)?.label || 'Off'}</span>
                </button>
              )}
              <button
                onClick={() => {
                  setShowDiagnostics((v) => !v);
                  setShowSettings(false);
                }}
                className="w-full px-3 py-2 rounded-lg hover:bg-white/10 flex items-center justify-between cursor-pointer"
              >
                <span className="flex items-center gap-2"><Activity className="w-3.5 h-3.5 text-cyan-400" /> Diagnostics</span>
                <span className="text-slate-400">{showDiagnostics ? 'ON' : 'OFF'}</span>
              </button>
              <button
                onClick={() => {
                  setShowSettings(false);
                  handleRetry();
                }}
                className="w-full px-3 py-2 rounded-lg hover:bg-white/10 flex items-center gap-2 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5 text-cyan-400" /> Reload Stream
              </button>
            </div>
          )}

          {settingsTab === 'server' && (
            <div className="space-y-0.5">
              <button
                onClick={() => setSettingsTab('main')}
                className="w-full px-2.5 py-1.5 text-[11px] text-slate-400 hover:text-white flex items-center gap-1 border-b border-[#142240] mb-1 cursor-pointer"
              >
                <ArrowLeft className="w-3 h-3" /> Back · Servers
              </button>
              {playableServers.map((srv) => (
                <button
                  key={srv.id}
                  onClick={() => {
                    failedServerIdsRef.current.clear();
                    setShowSettings(false);
                    setSettingsTab('main');
                    onSelectServer(srv.id);
                  }}
                  className="w-full px-3 py-1.5 rounded-lg hover:bg-white/10 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="truncate">{srv.serverName}</span>
                  {activeServer?.id === srv.id && <Check className="w-3.5 h-3.5 text-cyan-400 shrink-0" />}
                </button>
              ))}
            </div>
          )}

          {settingsTab === 'quality' && (
            <div className="space-y-0.5">
              <button
                onClick={() => setSettingsTab('main')}
                className="w-full px-2.5 py-1.5 text-[11px] text-slate-400 hover:text-white flex items-center gap-1 border-b border-[#142240] mb-1 cursor-pointer"
              >
                <ArrowLeft className="w-3 h-3" /> Back · Quality
              </button>
              {qualities.map((q) => (
                <button
                  key={q.index}
                  onClick={() => handleQualityChange(q.index)}
                  className="w-full px-3 py-1.5 rounded-lg hover:bg-white/10 flex items-center justify-between font-mono cursor-pointer"
                >
                  <span>{q.label}</span>
                  {selectedQuality === q.index && <Check className="w-3.5 h-3.5 text-cyan-400" />}
                </button>
              ))}
            </div>
          )}

          {settingsTab === 'audio' && (
            <div className="space-y-0.5">
              <button
                onClick={() => setSettingsTab('main')}
                className="w-full px-2.5 py-1.5 text-[11px] text-slate-400 hover:text-white flex items-center gap-1 border-b border-[#142240] mb-1 cursor-pointer"
              >
                <ArrowLeft className="w-3 h-3" /> Back · Audio
              </button>
              {audioTracks.map((t) => (
                <button
                  key={t.index}
                  onClick={() => handleAudioChange(t.index)}
                  className="w-full px-3 py-1.5 rounded-lg hover:bg-white/10 flex items-center justify-between cursor-pointer"
                >
                  <span className="truncate">{t.label}</span>
                  {selectedAudio === t.index && <Check className="w-3.5 h-3.5 text-cyan-400 shrink-0" />}
                </button>
              ))}
            </div>
          )}

          {settingsTab === 'subtitle' && (
            <div className="space-y-0.5">
              <button
                onClick={() => setSettingsTab('main')}
                className="w-full px-2.5 py-1.5 text-[11px] text-slate-400 hover:text-white flex items-center gap-1 border-b border-[#142240] mb-1 cursor-pointer"
              >
                <ArrowLeft className="w-3 h-3" /> Back · Subtitles
              </button>
              {subtitleTracks.map((t) => (
                <button
                  key={t.index}
                  onClick={() => handleSubtitleChange(t.index)}
                  className="w-full px-3 py-1.5 rounded-lg hover:bg-white/10 flex items-center justify-between cursor-pointer"
                >
                  <span className="truncate">{t.label}</span>
                  {selectedSubtitle === t.index && <Check className="w-3.5 h-3.5 text-cyan-400 shrink-0" />}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Bottom Cinema Controls Overlay (matching user reference screenshots) */}
      {hasPlayableServer && !errorMessage && (
        <div
          className={`absolute bottom-0 left-0 right-0 z-30 pt-8 pb-2.5 px-3 sm:px-5 bg-gradient-to-t from-black/95 via-black/60 to-transparent transition-opacity duration-200 space-y-2 ${
            showOverlay ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          {/* Centered Control Row: Fit | PiP | -10s | Big White Play/Pause | +10s | Settings | Fullscreen */}
          <div className="flex items-center justify-center gap-3 sm:gap-6">
            <button
              onClick={cycleFitMode}
              title={`Aspect: ${fitMode === 'contain' ? 'Fit 16:9' : fitMode === 'cover' ? 'Zoom Fill' : 'Stretch'}`}
              aria-label="Toggle video fit mode"
              className="w-9 h-9 rounded-full flex items-center justify-center text-white/90 hover:text-white hover:bg-white/15 transition-colors cursor-pointer"
            >
              <Move className="w-4.5 h-4.5" />
            </button>

            <button
              onClick={() => void togglePiP()}
              disabled={typeof document === 'undefined' || !document.pictureInPictureEnabled}
              title="Picture-in-Picture"
              aria-label="Picture-in-Picture"
              className="w-9 h-9 rounded-full flex items-center justify-center text-white/90 hover:text-white hover:bg-white/15 disabled:opacity-35 transition-colors cursor-pointer"
            >
              <PictureInPicture2 className="w-4.5 h-4.5" />
            </button>

            <button
              onClick={() => seekBy(-10)}
              title="Rewind 10 seconds"
              aria-label="Rewind 10 seconds"
              className="w-9 h-9 rounded-full flex items-center justify-center text-white hover:bg-white/15 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-5 h-5" />
            </button>

            <button
              onClick={() => void togglePlay()}
              title={isPlaying ? 'Pause' : 'Play'}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className="w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-white hover:bg-slate-200 text-[#040711] flex items-center justify-center shadow-lg transition-transform active:scale-95 cursor-pointer"
            >
              {isPlaying ? (
                <Pause className="w-5 h-5 sm:w-6 sm:h-6 fill-current" />
              ) : (
                <Play className="w-5 h-5 sm:w-6 sm:h-6 fill-current ml-0.5" />
              )}
            </button>

            <button
              onClick={() => seekBy(10)}
              title="Forward 10 seconds"
              aria-label="Forward 10 seconds"
              className="w-9 h-9 rounded-full flex items-center justify-center text-white hover:bg-white/15 transition-colors cursor-pointer"
            >
              <RotateCw className="w-5 h-5" />
            </button>

            <button
              onClick={() => {
                setSettingsTab('main');
                setShowSettings((v) => !v);
                setShowQualityMenu(false);
                clearHideTimer();
              }}
              title="Player Settings"
              aria-label="Player Settings"
              className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                showSettings ? 'bg-white/20 text-white' : 'text-white/90 hover:text-white hover:bg-white/15'
              }`}
            >
              <Settings className="w-4.5 h-4.5" />
            </button>

            <button
              onClick={() => void toggleFullscreen()}
              title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
              aria-label={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
              className="w-9 h-9 rounded-full flex items-center justify-center text-white/90 hover:text-white hover:bg-white/15 transition-colors cursor-pointer"
            >
              {isFullscreen ? <Minimize2 className="w-4.5 h-4.5" /> : <Maximize2 className="w-4.5 h-4.5" />}
            </button>
          </div>

          {/* Slim Red Progress / Live Edge Bar */}
          <div className="flex items-center gap-2.5 text-[10px] sm:text-[11px] font-mono text-white/90 tabular-nums">
            <span className="shrink-0 w-11">{isLiveStream ? 'LIVE' : formatClock(currentTime)}</span>
            {isSeekable ? (
              <input
                type="range"
                min={0}
                max={duration}
                step={0.5}
                value={Math.min(currentTime, duration)}
                onChange={(e) => handleSeekBar(Number(e.target.value))}
                aria-label="Seek timeline"
                className="flex-1 h-1 accent-rose-600 bg-white/30 rounded-full cursor-pointer"
              />
            ) : (
              <div className="flex-1 h-1 rounded-full bg-white/25 overflow-hidden relative">
                <div className="h-full w-full bg-rose-600 rounded-full" />
              </div>
            )}
            <span className="shrink-0 w-11 text-right">
              {isLiveStream ? '16:9' : isSeekable ? formatClock(duration) : 'LIVE'}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
