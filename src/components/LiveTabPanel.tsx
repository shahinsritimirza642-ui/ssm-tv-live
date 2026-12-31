import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CalendarClock, ExternalLink, Loader2, MapPin, Play, Radio, RefreshCw, Tv } from 'lucide-react';
import { sanitizeUrlForHref } from '../lib/validators';
import type { LiveMatch } from './LiveMatchesSection';

interface LiveMatchesApiResponse {
  fetchedAt?: string;
  liveCount: number;
  upcomingCount: number;
  finalCount: number;
  matches: LiveMatch[];
}

interface VerifiedLiveChannel {
  id: string;
  name: string;
  country?: string;
  countryCode?: string;
  kind?: 'live' | 'highlights';
  latencyMs?: number;
  corsAllowed?: boolean;
  serverCount: number;
}

interface LiveMatchStreamApiResponse {
  playable: boolean;
  channels: VerifiedLiveChannel[];
}

function formatLocalTime(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

interface LiveTabPanelProps {
  onCountsChange?: (counts: { liveCount: number; upcomingCount: number }) => void;
}

export const LiveTabPanel: React.FC<LiveTabPanelProps> = ({ onCountsChange }) => {
  const navigate = useNavigate();
  const [matches, setMatches] = useState<LiveMatch[]>([]);
  const [liveCount, setLiveCount] = useState(0);
  const [upcomingCount, setUpcomingCount] = useState(0);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [mode, setMode] = useState<'cricket-live' | 'all-live' | 'football-live' | 'upcoming'>('cricket-live');
  const [verifiedCricket, setVerifiedCricket] = useState<VerifiedLiveChannel[]>([]);
  const [verifiedFootball, setVerifiedFootball] = useState<VerifiedLiveChannel[]>([]);
  const [checkingChannels, setCheckingChannels] = useState(true);

  const loadVerifiedChannels = useCallback(async (force = false) => {
    setCheckingChannels(true);
    const qs = force ? '&fresh=1' : '';
    try {
      const [crRes, fbRes] = await Promise.all([
        fetch(`/api/sports/live-match-stream?sport=cricket${qs}`),
        fetch(`/api/sports/live-match-stream?sport=football${qs}`),
      ]);
      if (crRes.ok) {
        const data = (await crRes.json()) as LiveMatchStreamApiResponse;
        setVerifiedCricket(Array.isArray(data.channels) ? data.channels : []);
      }
      if (fbRes.ok) {
        const data = (await fbRes.json()) as LiveMatchStreamApiResponse;
        setVerifiedFootball(Array.isArray(data.channels) ? data.channels : []);
      }
    } catch {
      // keep previous verified list if network blips
    } finally {
      setCheckingChannels(false);
    }
  }, []);

  const load = useCallback(
    async (force = false) => {
      if (force) setRefreshing(true);
      try {
        const res = await fetch(`/api/sports/live-matches${force ? '?refresh=1' : ''}`);
        if (!res.ok) return;
        const data = (await res.json()) as LiveMatchesApiResponse;
        const list = Array.isArray(data.matches) ? data.matches : [];
        setMatches(list);
        setLiveCount(data.liveCount || 0);
        setUpcomingCount(data.upcomingCount || 0);
        setFetchedAt(data.fetchedAt || null);
        onCountsChange?.({ liveCount: data.liveCount || 0, upcomingCount: data.upcomingCount || 0 });
      } catch {
        // silent fallback
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [onCountsChange],
  );

  useEffect(() => {
    void load(false);
    void loadVerifiedChannels(false);
    const timer = window.setInterval(() => {
      void load(false);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [load, loadVerifiedChannels]);

  const liveCricket = useMemo(
    () =>
      matches
        .filter((m) => m.state === 'in' && m.sport === 'cricket')
        .sort((a, b) => (b.scope === 'international' ? 1 : 0) - (a.scope === 'international' ? 1 : 0)),
    [matches],
  );

  const liveFootball = useMemo(
    () =>
      matches
        .filter((m) => m.state === 'in' && m.sport === 'football')
        .sort((a, b) => (b.scope === 'international' ? 1 : 0) - (a.scope === 'international' ? 1 : 0)),
    [matches],
  );

  const allLive = useMemo(
    () =>
      matches
        .filter((m) => m.state === 'in')
        .sort((a, b) => {
          const ic = (b.scope === 'international' ? 2 : 0) + (b.sport === 'cricket' ? 1 : 0);
          const ia = (a.scope === 'international' ? 2 : 0) + (a.sport === 'cricket' ? 1 : 0);
          return ic - ia;
        }),
    [matches],
  );

  const upcoming = useMemo(
    () =>
      matches
        .filter((m) => m.state === 'pre')
        .sort((a, b) => {
          const ic = (b.sport === 'cricket' ? 2 : 0) + (b.scope === 'international' ? 1 : 0);
          const ia = (a.sport === 'cricket' ? 2 : 0) + (a.scope === 'international' ? 1 : 0);
          return ic - ia;
        }),
    [matches],
  );

  const displayed =
    mode === 'cricket-live'
      ? liveCricket
      : mode === 'football-live'
        ? liveFootball
        : mode === 'all-live'
          ? allLive
          : upcoming;

  const activeSport = mode === 'football-live' ? 'football' : 'cricket';
  const quickServers = useMemo(() => {
    if (mode === 'football-live') return verifiedFootball;
    if (mode === 'all-live') {
      const seen = new Set<string>();
      return [...verifiedCricket, ...verifiedFootball].filter((ch) => {
        if (seen.has(ch.id)) return false;
        seen.add(ch.id);
        return true;
      });
    }
    return verifiedCricket;
  }, [mode, verifiedCricket, verifiedFootball]);

  return (
    <section className="space-y-4">
      {/* Header */}
      <div className="rounded-2xl bg-[#121620] border border-[#242b3d] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <h2 className="font-display text-lg sm:text-xl font-bold text-white flex items-center gap-2">
            <Radio className="w-5 h-5 text-rose-500 animate-pulse" />
            Live Events &amp; Auto Player
          </h2>
          <p className="text-xs text-slate-300">
            Tap any match to <strong>auto-select and play</strong> the fastest working live sports channel inside SSM TV. Dead or offline channels are automatically hidden.
            {fetchedAt && (
              <span className="text-slate-400">
                {' '}· Updated {new Date(fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
            )}
          </p>
        </div>

        <button
          onClick={() => {
            void load(true);
            void loadVerifiedChannels(true);
          }}
          disabled={refreshing || checkingChannels}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1a2030] hover:bg-[#232b40] border border-[#2d3752] text-slate-100 text-xs font-semibold cursor-pointer disabled:opacity-60 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing || checkingChannels ? 'animate-spin' : ''}`} />
          Re-scan Live
        </button>
      </div>

      {/* Verified Working Live Channels Bar — ONLY currently playable streams */}
      <div className="rounded-2xl bg-[#0e121a] border border-emerald-500/30 p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
            <Play className="w-3.5 h-3.5 fill-current" />
            Working Live {mode === 'football-live' ? 'Football' : mode === 'all-live' ? 'Sports' : 'Cricket'} Channels ({quickServers.length}):
          </span>
          <span className="text-[11px] text-slate-400">
            Auto-checked · offline channels hidden
          </span>
        </div>
        {checkingChannels && quickServers.length === 0 ? (
          <div className="flex items-center gap-2 py-2 text-xs text-slate-300">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
            Checking which live sports channels are working right now...
          </div>
        ) : quickServers.length === 0 ? (
          <p className="text-xs text-amber-300/90 py-1">
            No public {activeSport} stream responded right now. Tap Re-scan Live to check again.
          </p>
        ) : (
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
            {quickServers.map((srv) => (
              <button
                key={srv.id}
                onClick={() => navigate(`/channel/${srv.id}`)}
                className="shrink-0 inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#151c29] hover:bg-[#1e2738] border border-emerald-500/35 hover:border-emerald-400 transition-colors cursor-pointer text-left"
              >
                <span className="w-6 h-6 rounded-full bg-emerald-500 text-[#090b10] flex items-center justify-center shrink-0">
                  <Play className="w-3 h-3 fill-current" />
                </span>
                <span className="flex flex-col leading-tight">
                  <span className="text-xs font-bold text-white whitespace-nowrap">{srv.name}</span>
                  <span className={`text-[10px] whitespace-nowrap ${srv.kind === 'highlights' ? 'text-amber-300' : 'text-emerald-300'}`}>
                    {srv.kind === 'highlights' ? 'Highlights' : 'LIVE TV'}
                    {(srv.countryCode || srv.country) ? ` · ${srv.countryCode || srv.country}` : ''}
                    {srv.latencyMs ? ` · ${srv.latencyMs}ms` : ''}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Mode Pills: Live Cricket | All Live | Football | Upcoming */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        <button
          onClick={() => setMode('cricket-live')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
            mode === 'cricket-live'
              ? 'bg-rose-600 text-white border-rose-400'
              : 'bg-[#081022] text-rose-200 border-rose-500/35 hover:bg-rose-500/15'
          }`}
        >
          <span className={`w-1.5 h-1.5 rounded-full ${mode === 'cricket-live' ? 'bg-white animate-pulse' : 'bg-rose-500'}`} />
          🏏 Live Cricket ({liveCricket.length})
        </button>

        <button
          onClick={() => setMode('all-live')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
            mode === 'all-live'
              ? 'bg-rose-600 text-white border-rose-400'
              : 'bg-[#081022] text-slate-200 border-[#1b2e58] hover:border-rose-500/40'
          }`}
        >
          All Live ({liveCount})
        </button>

        <button
          onClick={() => setMode('football-live')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
            mode === 'football-live'
              ? 'bg-sky-600 text-white border-sky-400'
              : 'bg-[#081022] text-slate-200 border-[#1b2e58] hover:border-sky-500/40'
          }`}
        >
          ⚽ Football ({liveFootball.length})
        </button>

        <button
          onClick={() => setMode('upcoming')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
            mode === 'upcoming'
              ? 'bg-cyan-500 text-[#040711] border-cyan-300'
              : 'bg-[#081022] text-cyan-200 border-cyan-500/35 hover:bg-cyan-500/15'
          }`}
        >
          <CalendarClock className="w-4 h-4" />
          Upcoming ({upcomingCount})
        </button>

        <Link
          to="/sports?tab=channels&sport=cricket"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0d1d3d] hover:bg-[#142b57] border border-cyan-500/30 text-cyan-200 text-xs font-semibold whitespace-nowrap shrink-0 ml-auto"
        >
          <Tv className="w-3.5 h-3.5" />
          All Sports Channels
        </Link>
      </div>

      {/* Matches Grid — Clicking ANY match or server pill plays INSIDE SSM TV */}
      {loading ? (
        <div className="rounded-2xl bg-[#081022] border border-[#162344] p-10 flex items-center justify-center gap-2.5 text-sm text-slate-300">
          <Loader2 className="w-5 h-5 animate-spin text-rose-400" />
          Loading all live cricket &amp; world matches...
        </div>
      ) : displayed.length === 0 ? (
        <div className="rounded-2xl bg-[#081022] border border-[#162344] p-10 text-center space-y-3">
          <p className="font-display font-semibold text-white">
            No {mode === 'upcoming' ? 'upcoming' : 'live'} matches in this tab right now
          </p>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            You can still tap any live cricket or football server button above to watch directly inside SSM TV.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {mode !== 'upcoming' && (
              <button
                onClick={() => setMode('upcoming')}
                className="px-4 py-2 rounded-lg bg-cyan-500 text-[#040711] text-xs font-bold cursor-pointer"
              >
                View Upcoming ({upcomingCount})
              </button>
            )}
            <button
              onClick={() => navigate(`/live-match?sport=${activeSport}`)}
              className="px-4 py-2 rounded-lg bg-emerald-500 text-[#090b10] text-xs font-bold cursor-pointer"
            >
              Play Live {activeSport === 'football' ? 'Football' : 'Cricket'} (Auto)
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {displayed.slice(0, 30).map((match) => {
            const safeScoreUrl = sanitizeUrlForHref(match.matchUrl);
            const isLive = match.state === 'in';
            const teamA = match.teams[0];
            const teamB = match.teams[1];
            const matchTitle =
              teamA?.name && teamB?.name ? `${teamA.name} vs ${teamB.name}` : match.name;
            const scoreLine =
              match.summary || `${teamA?.score || ''} ${teamB?.score || ''}`.trim();
            const liveParams = new URLSearchParams({
              id: match.id,
              sport: match.sport || 'cricket',
              match: matchTitle,
              ...(match.league ? { league: match.league } : {}),
              ...(scoreLine ? { score: scoreLine } : {}),
            });
            const liveHref = `/live-match?${liveParams.toString()}`;

            return (
              <article
                key={match.id}
                className={`group relative rounded-2xl border p-4 flex flex-col gap-3 transition-all focus-within:ring-2 focus-within:ring-rose-500 ${
                  isLive
                    ? 'bg-[#121620] border-rose-500/45 hover:border-rose-400 hover:bg-[#191f2e] shadow-lg shadow-black/30'
                    : 'bg-[#0e121a] border-[#22293b] hover:border-rose-500/40 hover:bg-[#151a26]'
                }`}
              >
                {/* Full-card 1-tap auto-picks & plays the fastest verified live stream */}
                <button
                  type="button"
                  onClick={() => navigate(liveHref)}
                  aria-label={`Watch ${matchTitle} live automatically inside SSM TV`}
                  className="absolute inset-0 z-0 rounded-2xl cursor-pointer"
                />

                {/* Top Meta */}
                <div className="flex items-start justify-between gap-2 text-[11px]">
                  <div className="min-w-0 flex flex-wrap items-center gap-1.5">
                    {match.scope === 'international' && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-200 text-[9px] font-bold uppercase shrink-0">
                        INTL
                      </span>
                    )}
                    <span className="font-semibold text-slate-300 truncate max-w-[190px]">
                      {match.sport === 'cricket' ? '🏏' : match.sport === 'football' ? '⚽' : '🏆'} {match.league}
                    </span>
                  </div>
                  {isLive ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold shrink-0">
                      LIVE
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#1d2436] text-slate-200 text-[10px] font-medium shrink-0">
                      <CalendarClock className="w-3 h-3" />
                      {formatLocalTime(match.date) || 'Soon'}
                    </span>
                  )}
                </div>

                {/* Teams & Live Scores */}
                <div className="space-y-1.5 flex-1">
                  {teamA && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-white truncate">
                        {teamA.name}
                      </span>
                      <span className="font-mono text-sm font-bold text-white tabular-nums shrink-0">
                        {isLive ? teamA.score || '—' : ''}
                      </span>
                    </div>
                  )}
                  {teamB && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-white truncate">
                        {teamB.name}
                      </span>
                      <span className="font-mono text-sm font-bold text-white tabular-nums shrink-0">
                        {isLive ? teamB.score || '—' : ''}
                      </span>
                    </div>
                  )}
                  {!teamA && !teamB && (
                    <p className="text-sm font-bold text-white">{match.name}</p>
                  )}
                  {(match.summary || match.statusText) && (
                    <p className={`text-xs truncate pt-0.5 ${isLive ? 'text-emerald-400 font-medium' : 'text-slate-400'}`}>
                      {match.summary || match.statusText}
                    </p>
                  )}
                  {match.venue && (
                    <p className="text-[11px] text-slate-500 flex items-center gap-1 truncate">
                      <MapPin className="w-3 h-3 shrink-0" />
                      <span className="truncate">{match.venue}</span>
                    </p>
                  )}
                </div>

                {/* Primary 1-Tap Auto-Play Button */}
                <div className="flex items-center gap-2 pt-2 border-t border-[#1f2636] pointer-events-none">
                  <span
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-xs font-bold transition-colors ${
                      isLive
                        ? 'bg-rose-600 group-hover:bg-rose-500 text-white'
                        : 'bg-[#192030] group-hover:bg-[#232d42] text-slate-100'
                    }`}
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    {isLive ? 'Watch Live (Auto)' : 'Open Live Channel'}
                  </span>

                  {safeScoreUrl && (
                    <a
                      href={safeScoreUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="Open live scorecard on ESPN"
                      className="relative z-10 pointer-events-auto py-2.5 px-2.5 rounded-xl bg-[#192030] hover:bg-[#232d42] text-slate-200 text-xs font-medium inline-flex items-center gap-1 shrink-0"
                    >
                      Score
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Brief honest availability note */}
      <p className="text-[11px] text-slate-400 text-center px-2">
        Note: Free public TV servers play right inside SSM TV. Exclusive pay-TV rights (like some private series streams) are only broadcast inside those companies&apos; paid apps and cannot be unlocked by any third-party app.
      </p>
    </section>
  );
};
