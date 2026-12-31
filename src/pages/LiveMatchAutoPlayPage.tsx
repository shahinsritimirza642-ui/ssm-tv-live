import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ExternalLink,
  Loader2,
  MapPin,
  Tv,
} from 'lucide-react';
import { useCatalog } from '../context/CatalogContext';
import { VideoPlayer } from '../components/VideoPlayer';
import { PlayZCircleTile, PlayZMarqueeStrip, PlayZServerRow, type PlayZServerButton } from '../components/PlayZPlayerChrome';
import { sanitizeUrlForHref } from '../lib/validators';
import type { LiveMatch } from '../components/LiveMatchesSection';
import type { Channel, StreamServer } from '../types/tv';

interface WorkingLiveChannel {
  id: string;
  name: string;
  countryCode: string;
  tag: string;
  kind?: 'live' | 'highlights';
  corsAllowed: boolean;
  latencyMs: number | null;
  quality: string;
  serverCount: number;
  primaryServerId: string;
}

interface LiveMatchStreamResponse {
  sport: string;
  playable: boolean;
  checkedAt?: string;
  bestChannel: WorkingLiveChannel | null;
  channels: WorkingLiveChannel[];
  servers: Array<StreamServer & { channelRefId?: string; channelRefName?: string }>;
  error?: string;
}

interface LiveMatchesApiResponse {
  matches?: LiveMatch[];
}

function normalizeMatchText(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export const LiveMatchAutoPlayPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { channels: catalogChannels, sportsChannels } = useCatalog();

  const matchId = searchParams.get('id') || '';
  const sport = (searchParams.get('sport') || 'cricket').toLowerCase();
  const matchName = searchParams.get('match') || 'Live Sports Match';
  const league = searchParams.get('league') || '';
  const scoreParam = searchParams.get('score') || '';

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [workingChannels, setWorkingChannels] = useState<WorkingLiveChannel[]>([]);
  const [servers, setServers] = useState<Array<StreamServer & { channelRefId?: string; channelRefName?: string }>>([]);
  const [selectedServerId, setSelectedServerId] = useState<string | null>(null);
  const [reloadSignal, setReloadSignal] = useState(0);

  const [liveMatches, setLiveMatches] = useState<LiveMatch[]>([]);
  const [scoreUpdatedAt, setScoreUpdatedAt] = useState<string | null>(null);

  const loadLiveStreams = useCallback(
    async (force = false) => {
      if (force) setRefreshing(true);
      else setLoading(true);
      setError(null);

      try {
        const params = new URLSearchParams({ sport });
        if (matchName) params.set('match', matchName);
        if (league) params.set('league', league);
        if (force) params.set('fresh', '1');

        const res = await fetch(`/api/sports/live-match-stream?${params.toString()}`);
        const data = (await res.json()) as LiveMatchStreamResponse;

        if (!res.ok || !data.playable || !Array.isArray(data.servers) || data.servers.length === 0) {
          setWorkingChannels([]);
          setServers([]);
          setSelectedServerId(null);
          setError(data.error || 'এই মুহূর্তে কোনো ফ্রি পাবলিক লাইভ স্পোর্টস চ্যানেল চালু পাওয়া যায়নি।');
          return;
        }

        setWorkingChannels(data.channels || []);
        setServers(data.servers);
        setSelectedServerId(data.servers[0].id);
      } catch {
        setError('সার্ভারের সাথে সংযোগ পাওয়া যায়নি। আবার চেষ্টা করুন।');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [sport, matchName, league],
  );

  const loadLiveScores = useCallback(async () => {
    try {
      const res = await fetch('/api/sports/live-matches');
      if (!res.ok) return;
      const data = (await res.json()) as LiveMatchesApiResponse;
      const list = Array.isArray(data.matches) ? data.matches : [];
      setLiveMatches(list);
      setScoreUpdatedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    } catch {
      // silent score refresh failure
    }
  }, []);

  useEffect(() => {
    void loadLiveStreams(false);
  }, [loadLiveStreams]);

  useEffect(() => {
    void loadLiveScores();
    const timer = window.setInterval(() => {
      void loadLiveScores();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [loadLiveScores]);

  const currentMatch = useMemo(() => {
    if (liveMatches.length === 0) return null;
    if (matchId) {
      const exact = liveMatches.find((m) => m.id === matchId);
      if (exact) return exact;
    }
    const target = normalizeMatchText(matchName);
    if (!target) return null;
    return (
      liveMatches.find((m) => {
        const pair = m.teams[0]?.name && m.teams[1]?.name ? `${m.teams[0].name} vs ${m.teams[1].name}` : m.name;
        return normalizeMatchText(pair) === target || normalizeMatchText(m.name) === target;
      }) ||
      liveMatches.find((m) => normalizeMatchText(m.name).includes(target) || target.includes(normalizeMatchText(m.name))) ||
      null
    );
  }, [liveMatches, matchId, matchName]);

  const otherLiveMatches = useMemo(() => {
    return liveMatches
      .filter((m) => m.state === 'in' && m.id !== currentMatch?.id)
      .slice(0, 10);
  }, [liveMatches, currentMatch]);

  // Lookup real logo URLs from catalog for working live sports channels
  const logoByChannelKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const ch of [...catalogChannels, ...sportsChannels]) {
      if (!ch.logoUrl) continue;
      map.set(ch.id.toLowerCase(), ch.logoUrl);
      map.set(ch.name.toLowerCase().replace(/[^a-z0-9]+/g, ''), ch.logoUrl);
    }
    return map;
  }, [catalogChannels, sportsChannels]);

  const getLogo = (id: string, name: string) =>
    logoByChannelKey.get(id.toLowerCase()) ||
    logoByChannelKey.get(name.toLowerCase().replace(/[^a-z0-9]+/g, '')) ||
    '';

  const activeServer = useMemo(
    () => servers.find((s) => s.id === selectedServerId) || servers[0] || null,
    [servers, selectedServerId],
  );

  const activeChannelName = activeServer?.channelRefName || activeServer?.serverName || 'Live Sports';

  const syntheticChannel: Channel = useMemo(
    () => ({
      id: activeServer?.channelRefId || 'live-sports',
      name: `${activeChannelName} · ${matchName}`,
      logoUrl: '',
      countryId: 'international',
      countryName: 'Live Sports',
      language: 'Live',
      categoryId: 'sports',
      categoryName: currentMatch?.league || league || sport.toUpperCase(),
      broadcaster: activeChannelName,
      description: `Auto-playing verified live public sports server (${activeChannelName}).`,
      officialWebsiteUrl: '',
      streamFormat: 'HLS',
      status: 'online',
      isActive: true,
      isFeatured: true,
      sortOrder: 0,
      activeServerCount: servers.length,
    }),
    [activeServer, activeChannelName, matchName, currentMatch, league, sport, servers.length],
  );

  const playZServerButtons: PlayZServerButton[] = useMemo(
    () =>
      workingChannels.map((ch, idx) => ({
        id: ch.primaryServerId,
        label: idx === 0 ? 'HD' : `Link ${idx + 1}`,
        sublabel: ch.kind === 'highlights' ? 'HL' : ch.name.split(' ')[0],
      })),
    [workingChannels],
  );

  const safeScorecardUrl = sanitizeUrlForHref(currentMatch?.matchUrl || '');
  const displayLeague = currentMatch?.league || league;
  const displayScore =
    currentMatch?.summary ||
    currentMatch?.statusText ||
    scoreParam;

  const marqueeText = [
    `LIVE: ${matchName}`,
    displayLeague ? `(${displayLeague})` : '',
    displayScore ? `— ${displayScore}` : '',
    '· Auto-verified live sports channels · Tap any logo below to switch instantly',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="max-w-7xl mx-auto sm:px-6 sm:pt-3 pb-12 bg-[#090b10]">
      {/* Desktop subtle Back row (on mobile Back arrow sits inside the video overlay like PlayZ screenshot) */}
      <div className="hidden lg:flex items-center justify-between gap-2 pb-2.5">
        <button
          onClick={() => navigate(-1)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#10141f] hover:bg-[#192030] border border-[#252d42] text-xs font-semibold text-white cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back
        </button>
        <span className="text-[11px] font-semibold text-emerald-400">
          {workingChannels.length} live working sports channels
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 lg:gap-5 items-start">
        {/* LEFT (Desktop) / STICKY TOP (Mobile): Player + PlayZ Server Row + Marquee */}
        <div className="lg:col-span-7 space-y-2.5 min-w-0">
          <div className="sticky top-0 z-30 lg:static bg-[#090b10]">
            <div className="bg-black sm:rounded-xl overflow-hidden border-b sm:border border-[#202738]">
              {loading ? (
                <div className="aspect-video w-full bg-[#0d1018] flex flex-col items-center justify-center gap-3 px-6 text-center">
                  <Loader2 className="w-8 h-8 animate-spin text-blue-500" />
                  <p className="font-display text-sm sm:text-base font-bold text-white">
                    সেরা লাইভ স্পোর্টস চ্যানেল অটোমেটিক সিলেক্ট হচ্ছে…
                  </p>
                </div>
              ) : error || servers.length === 0 ? (
                <div className="aspect-video w-full bg-[#0d1018] flex flex-col items-center justify-center gap-3 px-6 text-center">
                  <Tv className="w-9 h-9 text-slate-500" />
                  <p className="font-display text-sm sm:text-base font-bold text-white">
                    {error || 'No live stream found'}
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => void loadLiveStreams(true)}
                      className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold cursor-pointer"
                    >
                      আবার চেষ্টা করুন
                    </button>
                    <Link
                      to="/"
                      className="px-4 py-2 rounded-lg bg-[#191f2e] hover:bg-[#232b40] text-slate-200 text-xs font-semibold"
                    >
                      সব চ্যানেল
                    </Link>
                  </div>
                </div>
              ) : (
                <VideoPlayer
                  channel={syntheticChannel}
                  servers={servers}
                  selectedServerId={selectedServerId}
                  onSelectServer={(sid) => setSelectedServerId(sid)}
                  onBack={() => navigate(-1)}
                  compactEdge={true}
                  autoplay={true}
                  mutedStart={false}
                  autoFailover={true}
                  reloadSignal={reloadSignal}
                />
              )}
            </div>

            {/* PlayZ Refresh + ✓ HD / Link 2 / Link 3 Bar */}
            <PlayZServerRow
              servers={playZServerButtons}
              selectedServerId={
                workingChannels.find((c) => c.id === activeServer?.channelRefId)?.primaryServerId ||
                activeServer?.id ||
                null
              }
              onSelectServer={(sid) => setSelectedServerId(sid)}
              onReload={() => {
                setReloadSignal((n) => n + 1);
                void loadLiveScores();
                void loadLiveStreams(true);
              }}
              reloading={refreshing || loading}
            />

            {/* Slim PlayZ Scrolling Live Match Score Marquee */}
            <PlayZMarqueeStrip text={marqueeText} to="" />
          </div>

          {/* Mobile 4-Column Circular-Logo Grid of Verified Working Live Sports Channels */}
          <div className="lg:hidden px-3 space-y-3">
            {workingChannels.length > 0 && (
              <div className="grid grid-cols-4 gap-2">
                {workingChannels.map((ch) => (
                  <PlayZCircleTile
                    key={ch.id}
                    name={ch.kind === 'highlights' ? `${ch.name} (HL)` : ch.name}
                    logoUrl={getLogo(ch.id, ch.name)}
                    active={activeServer?.channelRefId === ch.id}
                    onClick={() => setSelectedServerId(ch.primaryServerId)}
                  />
                ))}
              </div>
            )}
          </div>

          {/* Auto-Refreshing Live Scoreboard Card */}
          <div className="mx-3 sm:mx-0 rounded-xl bg-[#10141f] border border-[#252d42] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold tracking-wide shrink-0">
                  {currentMatch?.state === 'pre' ? 'UPCOMING' : 'LIVE'}
                </span>
                {displayLeague && (
                  <span className="text-xs font-semibold text-slate-300 truncate">{displayLeague}</span>
                )}
              </div>
              {scoreUpdatedAt && (
                <span className="text-[10px] text-slate-500 font-mono tabular-nums">
                  {scoreUpdatedAt}
                </span>
              )}
            </div>

            {currentMatch && currentMatch.teams.length >= 2 ? (
              <div className="space-y-2">
                {currentMatch.teams.slice(0, 2).map((team, idx) => (
                  <div key={idx} className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {team.logoUrl ? (
                        <img
                          src={team.logoUrl}
                          alt={team.name}
                          className="w-7 h-7 rounded-full object-contain bg-white/95 p-0.5 shrink-0"
                        />
                      ) : (
                        <span className="w-7 h-7 rounded-full bg-[#1e2638] text-[10px] font-bold text-slate-300 flex items-center justify-center shrink-0">
                          {(team.name || 'T').slice(0, 2).toUpperCase()}
                        </span>
                      )}
                      <span className="font-display text-sm sm:text-base font-bold text-white truncate">
                        {team.name}
                      </span>
                    </div>
                    <span className="font-mono text-base sm:text-lg font-extrabold text-white tabular-nums shrink-0">
                      {team.score || '—'}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <h1 className="font-display text-base sm:text-lg font-bold text-white">{matchName}</h1>
            )}

            {displayScore && (
              <p className="text-xs sm:text-sm font-semibold text-emerald-400">{displayScore}</p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#1e2536]">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
                {currentMatch?.venue && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3 h-3 shrink-0" />
                    {currentMatch.venue}
                  </span>
                )}
                {currentMatch?.broadcasts && currentMatch.broadcasts.length > 0 && (
                  <span className="text-amber-300 font-medium">
                    Official TV: {currentMatch.broadcasts.join(', ')}
                  </span>
                )}
              </div>

              {safeScorecardUrl && (
                <a
                  href={safeScorecardUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1b2232] hover:bg-[#252f45] border border-[#2c3650] text-xs font-semibold text-slate-100"
                >
                  Scorecard
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          </div>

          {/* Other Live Matches Quick Switcher */}
          {otherLiveMatches.length > 0 && (
            <div className="px-3 sm:px-0 space-y-2">
              <h2 className="font-display text-sm font-bold text-white">Other Live Matches</h2>
              <div className="flex items-stretch gap-2 overflow-x-auto no-scrollbar pb-1">
                {otherLiveMatches.map((m) => {
                  const title =
                    m.teams[0]?.name && m.teams[1]?.name ? `${m.teams[0].name} vs ${m.teams[1].name}` : m.name;
                  const sText = m.summary || `${m.teams[0]?.score || ''} ${m.teams[1]?.score || ''}`.trim();
                  const p = new URLSearchParams({
                    id: m.id,
                    sport: m.sport || 'cricket',
                    match: title,
                    ...(m.league ? { league: m.league } : {}),
                    ...(sText ? { score: sText } : {}),
                  });
                  return (
                    <Link
                      key={m.id}
                      to={`/live-match?${p.toString()}`}
                      className="shrink-0 w-60 rounded-xl bg-[#10141f] hover:bg-[#171d2c] border border-[#252d42] hover:border-blue-500/60 p-3 flex flex-col justify-between gap-1 transition-colors"
                    >
                      <span className="text-[10px] font-bold text-rose-400 truncate">LIVE · {m.league}</span>
                      <p className="font-display text-xs font-bold text-white line-clamp-1">{title}</p>
                      {sText && <p className="text-[11px] text-emerald-400 truncate">{sText}</p>}
                    </Link>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* RIGHT (Desktop): 4-Column Circular-Logo Grid of Verified Working Live Sports Channels */}
        <aside className="hidden lg:block lg:col-span-5 bg-[#090b10] border border-[#222a3d] rounded-2xl p-3.5 lg:sticky lg:top-20">
          <div className="flex items-center justify-between mb-2.5 px-0.5">
            <h2 className="font-display text-sm font-bold text-white">Live Sports Channels</h2>
            <span className="text-[11px] font-mono text-slate-400">{workingChannels.length}</span>
          </div>
          <div className="grid grid-cols-4 gap-2">
            {workingChannels.map((ch) => (
              <PlayZCircleTile
                key={ch.id}
                name={ch.kind === 'highlights' ? `${ch.name} (HL)` : ch.name}
                logoUrl={getLogo(ch.id, ch.name)}
                active={activeServer?.channelRefId === ch.id}
                onClick={() => setSelectedServerId(ch.primaryServerId)}
              />
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
};
