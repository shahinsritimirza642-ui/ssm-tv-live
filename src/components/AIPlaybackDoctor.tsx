import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Gauge,
  Loader2,
  MessageCircle,
  Play,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { COUNTRY_CODE_BY_ID } from '../lib/countryFlags';
import { sanitizeUrlForHref } from '../lib/validators';
import { useViewerSettings } from '../context/ViewerSettingsContext';
import type { Channel, StreamServer } from '../types/tv';

export interface PlaybackIssue {
  reason: 'error' | 'stall' | 'slow_start' | 'no_stream';
  message: string;
}

interface AltChannelInfo {
  id: string;
  name: string;
  note: string;
}

interface SupportRepairResponse {
  reply?: string;
  error?: string;
  repairedChannel?: {
    id: string;
    name: string;
    liveCount: number;
    bestQuality: string;
    corsAllowed: boolean;
    officialWebsiteUrl: string;
    message: string;
  } | null;
  repairedServers?: Array<{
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
  }>;
  alternatives?: AltChannelInfo[];
}

interface AIPlaybackDoctorProps {
  channel: Channel;
  issue: PlaybackIssue | null;
  autoResolving: boolean;
  hasActiveServers: boolean;
  currentServerUrls: string[];
  officialUrl: string;
  onApplyRepairedServers: (servers: StreamServer[], message?: string) => void;
}

function renderBoldText(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function buildAutoPrompt(channelName: string, issue: PlaybackIssue): string {
  switch (issue.reason) {
    case 'slow_start':
      return `${channelName} চ্যানেলটি চালু হতে অনেক সময় লাগছে (${issue.message})। সার্ভার চেক করে দ্রুত চালু করার ব্যবস্থা করো।`;
    case 'stall':
      return `${channelName} চ্যানেলটি আটকে আটকে যাচ্ছে বা বাফার হচ্ছে (${issue.message})। ঠিক করার চেষ্টা করো।`;
    case 'no_stream':
      return `${channelName} চ্যানেলটির লাইভ সার্ভার পাওয়া যাচ্ছে না। নতুন সার্ভার খুঁজে দেখো বা বিকল্প চালু চ্যানেল দাও।`;
    default:
      return `${channelName} চ্যানেলটি চলছে না (${issue.message})। সার্ভার চেক করে ঠিক করে দাও বা চালু বিকল্প দেখাও।`;
  }
}

export const AIPlaybackDoctor: React.FC<AIPlaybackDoctorProps> = ({
  channel,
  issue,
  autoResolving,
  hasActiveServers,
  currentServerUrls,
  officialUrl,
  onApplyRepairedServers,
}) => {
  const navigate = useNavigate();
  const { settings: viewerSettings } = useViewerSettings();
  const attemptedKeysRef = useRef<Set<string>>(new Set());
  const currentUrlsRef = useRef<string[]>(currentServerUrls);
  currentUrlsRef.current = currentServerUrls;

  const [checking, setChecking] = useState(false);
  const [status, setStatus] = useState<'idle' | 'fixed' | 'needs_action' | 'error'>('idle');
  const [aiReply, setAiReply] = useState<string>('');
  const [alternatives, setAlternatives] = useState<AltChannelInfo[]>([]);
  const [corsBlockedNote, setCorsBlockedNote] = useState(false);
  const [foundLiveCount, setFoundLiveCount] = useState(0);
  const [appliedLowQuality, setAppliedLowQuality] = useState(false);

  // Reset doctor state whenever switching channels
  useEffect(() => {
    setChecking(false);
    setStatus('idle');
    setAiReply('');
    setAlternatives([]);
    setCorsBlockedNote(false);
    setFoundLiveCount(0);
    setAppliedLowQuality(false);
  }, [channel.id]);

  const runDiagnosis = useCallback(
    async (activeIssue: PlaybackIssue, force = false) => {
      const attemptKey = `${channel.id}:${activeIssue.reason}`;
      if (!force && attemptedKeysRef.current.has(attemptKey)) return;
      attemptedKeysRef.current.add(attemptKey);

      setChecking(true);
      setCorsBlockedNote(false);
      setAlternatives([]);

      const countryCode = channel.countryCode || COUNTRY_CODE_BY_ID[channel.countryId] || '';
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 8000);

      try {
        const res = await fetch('/api/ai/support', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            message: buildAutoPrompt(channel.name, activeIssue),
            forceFresh: force,
            fastProbe: true,
            currentChannel: {
              id: channel.id,
              name: channel.name,
              countryCode,
              categoryId: channel.categoryId,
            },
          }),
        });
        const data = (await res.json()) as SupportRepairResponse;

        if (!res.ok || data.error) {
          setStatus('error');
          setAiReply(data.error || 'এই মুহূর্তে AI অ্যাসিস্ট্যান্ট সাড়া দিতে পারেনি। একটু পর আবার চেষ্টা করুন।');
          return;
        }

        const servers = Array.isArray(data.repairedServers) ? data.repairedServers : [];
        const mappedServers: StreamServer[] = servers.map((s) => ({
          ...s,
          channelId: channel.id,
        }));

        const isCorsBlocked = Boolean(
          data.repairedChannel && data.repairedChannel.liveCount > 0 && !data.repairedChannel.corsAllowed,
        );
        setCorsBlockedNote(isCorsBlocked);
        setFoundLiveCount(servers.length);
        setAlternatives(Array.isArray(data.alternatives) ? data.alternatives : []);
        setAiReply(data.reply || '');

        const existingSet = new Set(currentUrlsRef.current.map((u) => u.trim()));
        const hasNewServer = mappedServers.some((s) => !existingSet.has(s.streamUrl.trim()));

        if (mappedServers.length > 0 && (force || hasNewServer || !hasActiveServers)) {
          onApplyRepairedServers(mappedServers, data.repairedChannel?.message);
          setStatus(isCorsBlocked ? 'needs_action' : 'fixed');
        } else if (mappedServers.length > 0 && !isCorsBlocked) {
          setStatus('fixed');
        } else {
          setStatus('needs_action');
        }
      } catch (err) {
        const aborted = err instanceof DOMException && err.name === 'AbortError';
        setStatus('error');
        setAiReply(
          aborted
            ? 'চেক করতে একটু বেশি সময় লাগছে। "Auto-Fix Now" চাপুন অথবা নিচের চালু চ্যানেলগুলো দেখুন।'
            : 'সার্ভারের সাথে সংযোগ পাওয়া যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।',
        );
      } finally {
        window.clearTimeout(timeoutId);
        setChecking(false);
      }
    },
    [channel.id, channel.name, channel.countryCode, channel.countryId, channel.categoryId, hasActiveServers, onApplyRepairedServers],
  );

  // Autonomous trigger: runs automatically when autoAiFix is enabled and a channel hits slow_start, stall, error, or no_stream
  useEffect(() => {
    if (autoResolving || !viewerSettings.autoAiFix) return;
    if (issue) {
      void runDiagnosis(issue, false);
      return;
    }
    if (!hasActiveServers) {
      const timer = window.setTimeout(() => {
        void runDiagnosis(
          { reason: 'no_stream', message: 'No active stream server found for this channel.' },
          false,
        );
      }, 500);
      return () => window.clearTimeout(timer);
    }
  }, [issue, autoResolving, viewerSettings.autoAiFix, hasActiveServers, runDiagnosis]);

  const handleForceLowQuality = () => {
    window.dispatchEvent(new CustomEvent('ssm-force-low-quality'));
    setAppliedLowQuality(true);
    window.setTimeout(() => setAppliedLowQuality(false), 3000);
  };

  const handleAskAI = () => {
    const countryCode = channel.countryCode || COUNTRY_CODE_BY_ID[channel.countryId] || '';
    const prompt = issue
      ? buildAutoPrompt(channel.name, issue)
      : `${channel.name} চ্যানেলটি দেখতে সাহায্য করো।`;
    window.dispatchEvent(
      new CustomEvent('ssm-open-ai-chat', {
        detail: {
          prompt,
          currentChannel: {
            id: channel.id,
            name: channel.name,
            countryCode,
            categoryId: channel.categoryId,
          },
        },
      }),
    );
  };

  const handleManualAutoFix = () => {
    const targetIssue: PlaybackIssue = issue || {
      reason: hasActiveServers ? 'stall' : 'no_stream',
      message: hasActiveServers ? 'Manual check requested' : 'No active server configured',
    };
    void runDiagnosis(targetIssue, true);
  };

  const safeOfficial = sanitizeUrlForHref(officialUrl);

  // Compact quiet strip when playback is healthy and no active issue
  if (!checking && status === 'idle' && !issue && hasActiveServers) {
    return (
      <div className="rounded-xl bg-[#071124] border border-[#172b52] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-6 h-6 rounded-full bg-cyan-500/15 border border-cyan-500/35 flex items-center justify-center text-cyan-300 shrink-0">
            <Sparkles className="w-3.5 h-3.5" />
          </span>
          <span className="text-xs text-slate-200 truncate">
            <span className="font-semibold text-white">AI প্লেব্যাক অ্যাসিস্ট্যান্ট</span>
            <span className="text-emerald-300 ml-1.5">· রেডি (সমস্যা হলে নিজে ঠিক করবে)</span>
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={handleForceLowQuality}
            title="ফাস্ট লো-কোয়ালিটি মোড"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0d1c3a] hover:bg-[#142b57] border border-[#1f396d] text-[11px] font-medium text-cyan-200 cursor-pointer whitespace-nowrap"
          >
            <Gauge className="w-3 h-3" />
            {appliedLowQuality ? 'Fast চালু!' : 'ফাস্ট মোড'}
          </button>
          <button
            onClick={handleManualAutoFix}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-[11px] font-semibold text-cyan-200 cursor-pointer whitespace-nowrap"
          >
            <Wrench className="w-3 h-3" />
            Auto-Fix
          </button>
          <button
            onClick={handleAskAI}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#06b6d4] hover:bg-[#22d3ee] text-[#040711] text-[11px] font-bold cursor-pointer whitespace-nowrap"
          >
            <MessageCircle className="w-3 h-3" />
            Ask AI
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`rounded-xl border p-3.5 space-y-2.5 transition-colors ${
        checking
          ? 'bg-[#08152e] border-cyan-500/45'
          : status === 'fixed'
            ? 'bg-emerald-500/10 border-emerald-500/40'
            : status === 'error'
              ? 'bg-rose-500/10 border-rose-500/40'
              : 'bg-amber-500/10 border-amber-500/35'
      }`}
    >
      {/* Header Row */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {checking ? (
            <Loader2 className="w-4 h-4 animate-spin text-cyan-300 shrink-0" />
          ) : status === 'fixed' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
          )}
          <div className="min-w-0">
            <p className="text-xs font-bold text-white leading-tight">
              {checking
                ? `AI নিজে থেকে ${channel.name} চেক ও ঠিক করছে...`
                : status === 'fixed'
                  ? `AI অটো-ফিক্স সম্পন্ন (${foundLiveCount}টি লাইভ সার্ভার পাওয়া গেছে)`
                  : corsBlockedNote
                    ? 'ব্রাউজার প্লেব্যাক ব্লকড — TV M3U প্লেয়ারে চলবে'
                    : 'AI প্লেব্যাক ডায়াগনস্টিক'}
            </p>
            {issue && !checking && (
              <p className="text-[11px] text-slate-300/90 truncate mt-0.5">{issue.message}</p>
            )}
          </div>
        </div>

        <Sparkles className="w-4 h-4 text-cyan-300/80 shrink-0" />
      </div>

      {/* Bengali AI Explanation */}
      {aiReply && !checking && (
        <p className="text-xs text-slate-100 leading-relaxed whitespace-pre-line">
          {renderBoldText(aiReply)}
        </p>
      )}

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
        <button
          onClick={handleManualAutoFix}
          disabled={checking}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#06b6d4] hover:bg-[#22d3ee] disabled:opacity-50 text-[#040711] text-[11px] font-bold cursor-pointer whitespace-nowrap"
        >
          <Wrench className="w-3.5 h-3.5" />
          {checking ? 'চেক হচ্ছে...' : 'Auto-Fix Now'}
        </button>

        <button
          onClick={handleForceLowQuality}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0d1c3a] hover:bg-[#142b57] border border-cyan-500/30 text-cyan-200 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
        >
          <Gauge className="w-3.5 h-3.5" />
          {appliedLowQuality ? 'লো কোয়ালিটি সেট!' : 'Low Quality (Fast)'}
        </button>

        <button
          onClick={handleAskAI}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0d1c3a] hover:bg-[#142b57] border border-[#223e75] text-slate-100 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
        >
          <MessageCircle className="w-3.5 h-3.5 text-cyan-300" />
          Ask AI
        </button>

        {corsBlockedNote && (
          <button
            onClick={() => navigate('/download')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
          >
            TV M3U লিংক
          </button>
        )}

        {safeOfficial && (
          <a
            href={safeOfficial}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0d1c3a] hover:bg-[#142b57] border border-[#223e75] text-cyan-200 text-[11px] font-medium whitespace-nowrap"
          >
            Official Site
            <ExternalLink className="w-3 h-3" />
          </a>
        )}
      </div>

      {/* Verified Working Alternative Channels */}
      {alternatives.length > 0 && !checking && (
        <div className="pt-2 border-t border-white/10 space-y-1.5">
          <p className="text-[11px] font-semibold text-emerald-300">চালু বিকল্প চ্যানেল (১-ট্যাপে দেখুন):</p>
          <div className="flex flex-wrap gap-1.5">
            {alternatives.map((alt) => (
              <button
                key={alt.id}
                onClick={() => navigate(`/channel/${encodeURIComponent(alt.id)}`)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-100 text-[11px] font-semibold cursor-pointer"
              >
                <Play className="w-3 h-3 fill-current" />
                {alt.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
