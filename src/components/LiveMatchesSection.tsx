import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CalendarClock, ExternalLink, Info, Loader2, MapPin, Play, Radio, RefreshCw, Search, Tv, X } from 'lucide-react';
import { sanitizeUrlForHref } from '../lib/validators';

export interface LiveMatchTeam {
  name: string;
  shortName: string;
  score: string;
  logoUrl: string;
  homeAway: string;
  winner?: boolean;
}

export interface LiveMatch {
  id: string;
  sport: 'cricket' | 'football' | 'basketball' | 'tennis' | 'rugby' | 'motorsports' | 'combat' | 'hockey' | 'nfl';
  sportLabel: string;
  scope?: 'international' | 'domestic';
  league: string;
  name: string;
  state: 'in' | 'pre' | 'post';
  statusText: string;
  summary: string;
  date: string;
  venue: string;
  broadcasts: string[];
  matchUrl?: string;
  teams: LiveMatchTeam[];
}

interface LiveMatchesResponse {
  fetchedAt: string;
  total: number;
  liveCount: number;
  upcomingCount: number;
  finalCount: number;
  internationalCount?: number;
  domesticCount?: number;
  countsBySport: Record<string, number>;
  matches: LiveMatch[];
}

interface LiveMatchesSectionProps {
  onSelectWatchSport?: (sportId: string) => void;
  compact?: boolean;
}

const SPORT_TABS: Array<{ id: string; label: string }> = [
  { id: 'all', label: 'All Sports' },
  { id: 'cricket', label: 'Cricket' },
  { id: 'football', label: 'Football' },
  { id: 'basketball', label: 'Basketball' },
  { id: 'tennis', label: 'Tennis' },
  { id: 'rugby', label: 'Rugby' },
  { id: 'motorsports', label: 'F1 / Motor' },
  { id: 'combat', label: 'MMA / UFC' },
  { id: 'hockey', label: 'Hockey' },
  { id: 'nfl', label: 'NFL' },
];

const STATE_TABS: Array<{ id: 'all' | 'in' | 'pre' | 'post'; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'in', label: 'LIVE Now' },
  { id: 'pre', label: 'Upcoming' },
  { id: 'post', label: 'Finished' },
];

const VERIFIED_LIVE_SPORTS_CHANNELS: Array<{ id: string; name: string; tag: string }> = [
  { id: 'dd-sports', name: 'DD Sports', tag: 'Fast · Live IN' },
  { id: 'a-sports', name: 'A Sports', tag: 'Cricket · PK' },
  { id: 'ten-sports-pakistan', name: 'Ten Sports PK', tag: 'Cricket · PK' },
  { id: 'ptv-sports', name: 'PTV Sports', tag: 'Cricket · PK' },
  { id: 'cricket-gold', name: 'Cricket Gold', tag: 'AU · Cricket' },
  { id: 'fifa-plus', name: 'FIFA+', tag: 'Football · Live' },
  { id: 'bein-sports-xtra', name: 'beIN SPORTS XTRA', tag: 'Football · Live' },
];

interface InAppQuickServer {
  label: string;
  channelId: string;
}

function getInAppServersForMatch(match: LiveMatch): InAppQuickServer[] {
  const hay = `${match.league} ${match.name}`.toLowerCase();
  if (match.sport === 'cricket' && (hay.includes('pakistan') || hay.includes('psl'))) {
    return [
      { label: 'A Sports', channelId: 'a-sports' },
      { label: 'PTV Sports', channelId: 'ptv-sports' },
      { label: 'DD Sports', channelId: 'dd-sports' },
      { label: 'Ten Sports PK', channelId: 'ten-sports-pakistan' },
    ];
  }
  if (match.sport === 'cricket') {
    return [
      { label: 'DD Sports', channelId: 'dd-sports' },
      { label: 'A Sports', channelId: 'a-sports' },
      { label: 'Ten Sports PK', channelId: 'ten-sports-pakistan' },
      { label: 'PTV Sports', channelId: 'ptv-sports' },
    ];
  }
  if (match.sport === 'football') {
    return [
      { label: 'FIFA+', channelId: 'fifa-plus' },
      { label: 'beIN SPORTS XTRA', channelId: 'bein-sports-xtra' },
    ];
  }
  return [];
}

function getOfficialBroadcastHint(match: LiveMatch): string {
  const hay = `${match.league} ${match.name}`.toLowerCase();
  if (match.sport === 'cricket' && (hay.includes('australia') || hay.includes('new zealand'))) {
    return 'Tap a server button below to play live inside SSM TV. Exclusive pay-TV series rights may require the broadcaster’s own app.';
  }
  if (match.sport === 'cricket' && match.scope === 'international') {
    return 'Tap a live cricket server below to watch right inside SSM TV (exclusive paid broadcasts are not bypassed).';
  }
  return '';
}

function formatLocalKickoff(iso: string): string {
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

const TeamBadge: React.FC<{ team: LiveMatchTeam }> = ({ team }) => {
  const [failed, setFailed] = useState(false);
  const safeLogo = team.logoUrl && /^https?:\/\//i.test(team.logoUrl) ? team.logoUrl : '';
  if (safeLogo && !failed) {
    return (
      <div className="w-8 h-8 rounded-full bg-white p-1 flex items-center justify-center shrink-0 overflow-hidden">
        <img
          src={safeLogo}
          alt={team.name}
          loading="lazy"
          onError={() => setFailed(true)}
          className="w-full h-full object-contain"
        />
      </div>
    );
  }
  return (
    <div className="w-8 h-8 rounded-full bg-[#13254a] border border-[#243d70] flex items-center justify-center shrink-0 text-[10px] font-bold text-cyan-200">
      {(team.shortName || team.name).slice(0, 3).toUpperCase()}
    </div>
  );
};

export const LiveMatchesSection: React.FC<LiveMatchesSectionProps> = ({
  onSelectWatchSport,
  compact = false,
}) => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [matches, setMatches] = useState<LiveMatch[]>([]);
  const [countsBySport, setCountsBySport] = useState<Record<string, number>>({});
  const [liveCount, setLiveCount] = useState(0);
  const [upcomingCount, setUpcomingCount] = useState(0);
  const [finalCount, setFinalCount] = useState(0);
  const [internationalCount, setInternationalCount] = useState(0);
  const [domesticCount, setDomesticCount] = useState(0);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [scopeFilter, setScopeFilter] = useState<'all' | 'international' | 'domestic'>('all');
  const [sportFilter, setSportFilter] = useState<string>(() => {
    const sp = (searchParams.get('sport') || 'all').toLowerCase();
    return ['all', 'cricket', 'football', 'basketball', 'tennis', 'rugby', 'motorsports', 'combat', 'hockey', 'nfl'].includes(sp)
      ? sp
      : 'all';
  });
  const [stateFilter, setStateFilter] = useState<'all' | 'in' | 'pre' | 'post'>(() => {
    const st = (searchParams.get('state') || '').toLowerCase();
    return st === 'in' || st === 'pre' || st === 'post' || st === 'all' ? st : 'in';
  });
  const [userChoseState, setUserChoseState] = useState<boolean>(() => Boolean(searchParams.get('state')));
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(compact ? 6 : 24);

  const loadMatches = useCallback(async (force = false) => {
    if (force) setRefreshing(true);
    else setLoading((prev) => prev);
    setError(null);
    try {
      const res = await fetch(`/api/sports/live-matches${force ? '?refresh=1' : ''}`);
      if (!res.ok) {
        throw new Error(`Scoreboard returned HTTP ${res.status}.`);
      }
      const data = (await res.json()) as LiveMatchesResponse;
      setMatches(Array.isArray(data.matches) ? data.matches : []);
      setCountsBySport(data.countsBySport || {});
      setLiveCount(data.liveCount || 0);
      setUpcomingCount(data.upcomingCount || 0);
      setFinalCount(data.finalCount || 0);
      setInternationalCount(data.internationalCount || 0);
      setDomesticCount(data.domesticCount || 0);
      setFetchedAt(data.fetchedAt || null);
      if (!userChoseState && (data.liveCount || 0) === 0 && (data.upcomingCount || 0) > 0) {
        setStateFilter('pre');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load live matches right now.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [userChoseState]);

  useEffect(() => {
    const st = (searchParams.get('state') || '').toLowerCase();
    if (st === 'in' || st === 'pre' || st === 'post' || st === 'all') {
      setStateFilter(st);
      setUserChoseState(true);
    }
    const sp = (searchParams.get('sport') || '').toLowerCase();
    if (sp && ['all', 'cricket', 'football', 'basketball', 'tennis', 'rugby', 'motorsports', 'combat', 'hockey', 'nfl'].includes(sp)) {
      setSportFilter(sp);
    }
  }, [searchParams]);

  useEffect(() => {
    void loadMatches(false);
    const timer = window.setInterval(() => {
      void loadMatches(false);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [loadMatches]);

  useEffect(() => {
    setVisibleLimit(compact ? 6 : 24);
  }, [scopeFilter, sportFilter, stateFilter, searchQuery, compact]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return matches.filter((m) => {
      if (scopeFilter !== 'all' && (m.scope || 'domestic') !== scopeFilter) return false;
      if (sportFilter !== 'all' && m.sport !== sportFilter) return false;
      if (stateFilter !== 'all' && m.state !== stateFilter) return false;
      if (q) {
        const hay = [
          m.name,
          m.league,
          m.sportLabel,
          m.scope || '',
          m.venue,
          ...m.teams.map((t) => `${t.name} ${t.shortName}`),
          ...m.broadcasts,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [matches, scopeFilter, sportFilter, stateFilter, searchQuery]);

  const mapWatchSportId = (sport: LiveMatch['sport']) => {
    if (sport === 'hockey' || sport === 'nfl') return 'all';
    return sport;
  };

  return (
    <div className="space-y-4">
      {/* Header Stats Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h2 className="font-display text-lg sm:text-xl font-bold text-white flex items-center gap-2">
              <Radio className={`w-4 h-4 ${liveCount > 0 ? 'text-rose-500 animate-pulse' : 'text-cyan-400'}`} />
              Live Matches &amp; Today&apos;s Fixtures
            </h2>
          </div>
          <p className="text-xs text-slate-400">
            <span className="text-rose-400 font-semibold tabular-nums">{liveCount} LIVE</span>
            {' · '}
            <span className="text-cyan-300 tabular-nums">{upcomingCount} Upcoming</span>
            {' · '}
            <span className="text-slate-300 tabular-nums">{finalCount} Finished</span>
            {fetchedAt && (
              <>
                {' · '}
                Updated {new Date(fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </>
            )}
          </p>
        </div>

        <button
          onClick={() => void loadMatches(true)}
          disabled={refreshing || loading}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0d1d3d] hover:bg-[#142b57] border border-cyan-500/35 text-cyan-200 text-xs font-semibold cursor-pointer disabled:opacity-60 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh Scores
        </button>
      </div>

      {/* Honest Sports Channels & Highlights Strip */}
      <div className="rounded-2xl bg-[#071124] border border-[#1a2f59] p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
            <Tv className="w-3.5 h-3.5 text-cyan-400" />
            Free Sports TV Channels &amp; Highlights
          </div>
          <span className="text-[11px] text-amber-300/90">
            * রাইটস-সুরক্ষিত লাইভ ম্যাচ (যেমন AUS vs NZ) এগুলোতে নাও থাকতে পারে
          </span>
        </div>
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          {VERIFIED_LIVE_SPORTS_CHANNELS.map((ch) => (
            <button
              key={ch.id}
              onClick={() => navigate(`/channel/${ch.id}`)}
              className="shrink-0 inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-[#0c1c3b] hover:bg-[#142d5e] border border-cyan-500/30 hover:border-cyan-400/60 transition-colors cursor-pointer text-left"
            >
              <span className="w-6 h-6 rounded-full bg-emerald-500/20 text-emerald-300 flex items-center justify-center shrink-0">
                <Play className="w-3 h-3 fill-current" />
              </span>
              <span className="flex flex-col leading-tight">
                <span className="text-xs font-semibold text-white whitespace-nowrap">{ch.name}</span>
                <span className="text-[10px] text-cyan-300/90 whitespace-nowrap">{ch.tag}</span>
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Filters (hidden only when compact home preview shows few cards) */}
      {!compact && (
        <div className="space-y-2.5">
          {/* Separate International vs Domestic & Leagues Scope Tabs */}
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'all', label: 'All Matches', count: matches.length },
                { id: 'international', label: 'International', count: internationalCount },
                { id: 'domestic', label: 'Domestic & Leagues', count: domesticCount },
              ] as const
            ).map((sc) => (
              <button
                key={sc.id}
                onClick={() => setScopeFilter(sc.id)}
                className={`py-2.5 px-2 sm:px-3 rounded-xl text-[11px] sm:text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap truncate ${
                  scopeFilter === sc.id
                    ? sc.id === 'international'
                      ? 'bg-emerald-500/20 border-emerald-400 text-emerald-100'
                      : 'bg-cyan-500/20 border-cyan-400 text-cyan-100'
                    : 'bg-[#081022] border-[#1a2b52] text-slate-300 hover:border-cyan-500/40'
                }`}
              >
                {sc.label} {sc.count > 0 ? `(${sc.count})` : ''}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
            {SPORT_TABS.map((tab) => {
              const cnt = countsBySport[tab.id] || 0;
              if (tab.id !== 'all' && cnt === 0) return null;
              return (
                <button
                  key={tab.id}
                  onClick={() => setSportFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    sportFilter === tab.id
                      ? 'bg-cyan-500 text-[#040711] border-cyan-400'
                      : 'bg-[#081022] border-[#1a2b52] text-slate-300 hover:border-cyan-500/40'
                  }`}
                >
                  {tab.label} {cnt > 0 ? `(${cnt})` : ''}
                </button>
              );
            })}
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {STATE_TABS.map((st) => {
                const stCount =
                  st.id === 'in'
                    ? liveCount
                    : st.id === 'pre'
                      ? upcomingCount
                      : st.id === 'post'
                        ? finalCount
                        : matches.length;
                return (
                  <button
                    key={st.id}
                    onClick={() => {
                      setUserChoseState(true);
                      setStateFilter(st.id);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      stateFilter === st.id
                        ? st.id === 'in'
                          ? 'bg-rose-600 border-rose-400 text-white'
                          : st.id === 'pre'
                            ? 'bg-cyan-500 border-cyan-300 text-[#040711]'
                            : 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                        : 'bg-[#081022] border-[#1a2b52] text-slate-300 hover:border-cyan-500/30'
                    }`}
                  >
                    {st.id === 'in' && <span className={`w-1.5 h-1.5 rounded-full ${stateFilter === 'in' ? 'bg-white animate-pulse' : 'bg-rose-500'}`} />}
                    <span>{st.label}</span>
                    <span className="tabular-nums opacity-85">({stCount})</span>
                  </button>
                );
              })}
            </div>

            <div className="relative flex-1 sm:max-w-sm sm:ml-auto">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search club, country, or league..."
                className="w-full h-9 pl-8 pr-8 rounded-lg bg-[#081022] border border-[#1a2b52] focus:border-cyan-500/60 focus:outline-none text-xs text-white placeholder:text-slate-500"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="p-1 text-slate-400 hover:text-white absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Loading / Error / Empty */}
      {loading ? (
        <div className="rounded-2xl bg-[#081022] border border-[#162344] p-10 flex items-center justify-center gap-2.5 text-sm text-slate-300">
          <Loader2 className="w-5 h-5 animate-spin text-cyan-400" />
          Loading live scores &amp; today&apos;s fixtures...
        </div>
      ) : error ? (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-4 text-xs text-rose-200 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            onClick={() => void loadMatches(true)}
            className="px-3 py-1.5 rounded-lg bg-rose-500/20 border border-rose-500/40 text-rose-100 font-semibold cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl bg-[#081022] border border-[#162344] p-8 text-center text-xs text-slate-400">
          No matching live or upcoming fixtures found right now.
        </div>
      ) : (
        <div className="space-y-4">
          <div className={`grid grid-cols-1 sm:grid-cols-2 ${compact ? 'lg:grid-cols-3' : 'lg:grid-cols-3 xl:grid-cols-3'} gap-3.5`}>
            {filtered.slice(0, visibleLimit).map((match) => {
              const localTime = formatLocalKickoff(match.date);
              return (
                <article
                  key={match.id}
                  className={`rounded-2xl border p-4 flex flex-col gap-3 transition-colors ${
                    match.state === 'in'
                      ? 'bg-[#0b1630] border-rose-500/40'
                      : 'bg-[#081022] border-[#162344] hover:border-cyan-500/35'
                  }`}
                >
                  {/* Top Meta */}
                  <div className="flex items-start justify-between gap-2 text-[11px]">
                    <div className="min-w-0 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      {match.scope === 'international' && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-200 text-[9px] font-bold uppercase tracking-wide shrink-0">
                          INTL
                        </span>
                      )}
                      <span className="font-semibold text-cyan-300 uppercase tracking-wide">
                        {match.sportLabel}
                      </span>
                      <span className="text-slate-500">·</span>
                      <span className="text-slate-300 truncate max-w-[180px]">{match.league}</span>
                    </div>

                    {match.state === 'in' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold shrink-0">
                        <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                        LIVE
                      </span>
                    ) : match.state === 'post' ? (
                      <span className="px-2 py-0.5 rounded bg-slate-700/60 text-slate-200 text-[10px] font-medium shrink-0">
                        Final
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-200 text-[10px] font-medium shrink-0">
                        <CalendarClock className="w-3 h-3" />
                        Soon
                      </span>
                    )}
                  </div>

                  {/* Teams & Scores */}
                  <div className="space-y-2.5 flex-1">
                    {match.teams.length > 0 ? (
                      match.teams.slice(0, 2).map((team, idx) => (
                        <div key={`${match.id}_t${idx}`} className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <TeamBadge team={team} />
                            <span
                              className={`text-sm truncate ${
                                team.winner ? 'font-bold text-white' : 'font-medium text-slate-100'
                              }`}
                            >
                              {team.name}
                            </span>
                          </div>
                          <span
                            className={`font-mono text-sm tabular-nums shrink-0 ${
                              match.state === 'in'
                                ? 'font-bold text-white'
                                : team.winner
                                  ? 'font-bold text-emerald-300'
                                  : 'text-slate-300'
                            }`}
                          >
                            {match.state === 'pre' && (!team.score || team.score === '0') ? '—' : team.score}
                          </span>
                        </div>
                      ))
                    ) : (
                      <p className="text-sm font-semibold text-white">{match.name}</p>
                    )}
                  </div>

                  {/* Status / Summary / Venue */}
                  <div className="space-y-1 pt-2 border-t border-[#142240] text-[11px] text-slate-400">
                    <div className="flex items-center justify-between gap-2">
                      <span className={match.state === 'in' ? 'text-rose-300 font-medium truncate' : 'text-slate-300 truncate'}>
                        {match.state === 'pre' && localTime ? localTime : match.statusText}
                      </span>
                      {match.broadcasts.length > 0 && (
                        <span className="text-cyan-300/90 font-mono truncate max-w-[140px]">
                          TV: {match.broadcasts.join(', ')}
                        </span>
                      )}
                    </div>
                    {match.summary && (
                      <p className="text-emerald-300/95 font-medium truncate">{match.summary}</p>
                    )}
                    {match.venue && (
                      <p className="flex items-center gap-1 text-slate-500 truncate">
                        <MapPin className="w-3 h-3 shrink-0" />
                        <span className="truncate">{match.venue}</span>
                      </p>
                    )}
                    {match.broadcasts.length === 0 && getOfficialBroadcastHint(match) && (
                      <p className="text-[10px] text-amber-300/90 leading-snug pt-0.5">
                        {getOfficialBroadcastHint(match)}
                      </p>
                    )}
                  </div>

                  {/* In-App Live Servers + Optional External Live Score */}
                  {(() => {
                    const safeMatchUrl = sanitizeUrlForHref(match.matchUrl);
                    const inAppServers = getInAppServersForMatch(match);
                    return (
                      <div className="space-y-2">
                        {match.state === 'in' && inAppServers.length > 0 && (
                          <div className="rounded-lg bg-[#0d1a36] border border-emerald-500/30 p-2 space-y-1.5">
                            <p className="text-[10px] font-semibold text-emerald-300 flex items-center gap-1">
                              <Play className="w-2.5 h-2.5 fill-current shrink-0" />
                              Play In-App Live Servers:
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {inAppServers.map((srv) => (
                                <button
                                  key={srv.channelId}
                                  type="button"
                                  onClick={() => navigate(`/channel/${srv.channelId}`)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-emerald-500/15 hover:bg-emerald-500/30 border border-emerald-500/40 text-[10px] font-semibold text-emerald-100 whitespace-nowrap cursor-pointer"
                                >
                                  <Play className="w-2.5 h-2.5 fill-current" />
                                  {srv.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              const params = new URLSearchParams({
                                id: match.id,
                                sport: match.sport || 'cricket',
                                match: match.name,
                                ...(match.league ? { league: match.league } : {}),
                                ...(match.summary ? { score: match.summary } : {}),
                              });
                              navigate(`/live-match?${params.toString()}`);
                            }}
                            className={`flex-1 py-2 px-3 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                              match.state === 'in'
                                ? 'bg-rose-600 hover:bg-rose-500 text-white'
                                : 'bg-[#0d1d3d] hover:bg-[#142b57] border border-cyan-500/30 text-cyan-200'
                            }`}
                          >
                            <Play className="w-3.5 h-3.5 fill-current" />
                            {match.state === 'in' ? 'Watch Live (Auto)' : 'Open Live Channel'}
                          </button>

                          {safeMatchUrl && (
                            <a
                              href={safeMatchUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Open external live scorecard"
                              className="py-2 px-2.5 rounded-lg bg-[#0d1d3d] hover:bg-[#142b57] border border-cyan-500/30 text-cyan-200 text-xs font-semibold inline-flex items-center justify-center gap-1 shrink-0 whitespace-nowrap"
                            >
                              Score
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </article>
              );
            })}
          </div>

          {!compact && filtered.length > visibleLimit && (
            <div className="flex justify-center pt-1">
              <button
                onClick={() => setVisibleLimit((n) => n + 24)}
                className="px-6 py-2.5 rounded-xl bg-[#0d1d3d] hover:bg-[#142b57] border border-cyan-500/35 text-cyan-200 text-xs font-semibold cursor-pointer"
              >
                Show More Matches ({filtered.length - visibleLimit} remaining)
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
