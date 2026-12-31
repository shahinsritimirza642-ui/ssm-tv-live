import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronRight, Download, Globe, Loader2, Radio, RefreshCw, Search, ShieldCheck, Trophy, Tv, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCatalog } from '../context/CatalogContext';
import { COUNTRY_CODE_BY_ID, countryCodeToFlag } from '../lib/countryFlags';
import { consumeSavedScroll, saveListScrollAndUrl } from '../lib/navigationState';
import {
  SPORT_CATEGORIES,
  SPORT_CATEGORY_BY_ID,
  classifyChannelSports,
  isSportsChannel,
  type SportCategoryId,
} from '../lib/sportCategories';
import type { Channel } from '../types/tv';
import { ChannelCard } from '../components/ChannelCard';
import { LiveMatchesSection } from '../components/LiveMatchesSection';

const REGION_FILTERS = [
  { id: 'all', label: 'All Regions', codes: [] as string[], flag: '🌐' },
  { id: 'bd', label: 'Bangladesh', codes: ['BD'], flag: '🇧🇩' },
  { id: 'in', label: 'India', codes: ['IN'], flag: '🇮🇳' },
  { id: 'pk', label: 'Pakistan', codes: ['PK'], flag: '🇵🇰' },
  { id: 'au', label: 'Australia', codes: ['AU'], flag: '🇦🇺' },
  { id: 'gb', label: 'UK & Ireland', codes: ['GB', 'UK', 'IE'], flag: '🇬🇧' },
  { id: 'nz', label: 'New Zealand', codes: ['NZ'], flag: '🇳🇿' },
  { id: 'za', label: 'South Africa', codes: ['ZA', 'ZW', 'KE', 'NG', 'GH'], flag: '🇿🇦' },
  { id: 'wi', label: 'West Indies', codes: ['JM', 'TT', 'BB', 'GY', 'BS', 'LC', 'AG', 'WI'], flag: '🏏' },
  { id: 'me', label: 'UAE & Middle East', codes: ['AE', 'QA', 'SA', 'KW', 'OM', 'BH', 'EG', 'JO', 'IQ'], flag: '🇦🇪' },
  { id: 'us', label: 'USA & Canada', codes: ['US', 'CA'], flag: '🇺🇸' },
  { id: 'eu', label: 'Europe', codes: ['ES', 'FR', 'DE', 'IT', 'PT', 'NL', 'TR', 'PL', 'SE', 'NO', 'RO', 'GR'], flag: '🇪🇺' },
  { id: 'la', label: 'Latin America', codes: ['BR', 'AR', 'MX', 'CL', 'CO', 'PE', 'UY'], flag: '🌎' },
  { id: 'as', label: 'Asia', codes: ['JP', 'KR', 'CN', 'MY', 'SG', 'ID', 'TH', 'PH', 'VN', 'NP', 'LK'], flag: '🌏' },
];

const PAGE_SIZE = 40;
const SECTION_PREVIEW_COUNT = 8;

type ClassifiedSportChannel = Channel & {
  sportPrimary: SportCategoryId;
  sportTags: SportCategoryId[];
};

export const SportsPage: React.FC = () => {
  const { user, isAdmin } = useAuth();
  const {
    channels,
    sportsChannels,
    sportsCountries,
    sportsLoading,
    serversByChannel,
    favoriteIds,
    globalSportsCount,
    loadSportsDiscovery,
    toggleFavorite,
  } = useCatalog();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const scrollRestoredRef = useRef(false);

  useEffect(() => {
    saveListScrollAndUrl(`${location.pathname}${location.search}`);
  }, [location.pathname, location.search]);

  useEffect(() => {
    if (scrollRestoredRef.current || (sportsLoading && sportsChannels.length === 0)) return;
    const saved = consumeSavedScroll(`${location.pathname}${location.search}`);
    if (saved !== null) {
      scrollRestoredRef.current = true;
      window.requestAnimationFrame(() => {
        window.scrollTo({ top: saved, behavior: 'auto' });
      });
    } else {
      scrollRestoredRef.current = true;
    }
  }, [sportsLoading, sportsChannels.length, location.pathname, location.search]);

  const [activeTab, setActiveTab] = useState<'matches' | 'channels'>(() =>
    searchParams.get('tab') === 'channels' || searchParams.get('sport') ? 'channels' : 'matches',
  );
  const [selectedSport, setSelectedSport] = useState<string>(() => {
    const raw = (searchParams.get('sport') || 'all').toLowerCase();
    return raw === 'all' || raw in SPORT_CATEGORY_BY_ID ? raw : 'all';
  });
  const [selectedRegion, setSelectedRegion] = useState<string>('all');
  const [selectedCountryCode, setSelectedCountryCode] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [playableOnly, setPlayableOnly] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [discoveryNote, setDiscoveryNote] = useState<string | null>(null);

  useEffect(() => {
    const t = searchParams.get('tab');
    const sp = (searchParams.get('sport') || '').toLowerCase();
    if (t === 'channels' || t === 'matches') {
      setActiveTab(t);
    } else if (sp) {
      setActiveTab('channels');
    }
    if (sp && (sp === 'all' || sp in SPORT_CATEGORY_BY_ID)) {
      setSelectedSport(sp);
    }
  }, [searchParams]);

  // Automatically fetch ALL sports channels from ALL countries when opening /sports
  useEffect(() => {
    void loadSportsDiscovery(false);
  }, [loadSportsDiscovery]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [selectedSport, selectedRegion, selectedCountryCode, searchQuery, playableOnly]);

  // Merge Firestore/curated sports broadcasters first, then ALL IPTV-org sports channels across all countries
  const allMergedSports = useMemo<ClassifiedSportChannel[]>(() => {
    const byId = new Map<string, ClassifiedSportChannel>();
    const byNorm = new Set<string>();

    const add = (ch: Channel) => {
      if (!ch.isActive) return;
      const code = (ch.countryCode || COUNTRY_CODE_BY_ID[ch.countryId] || 'INT').toUpperCase();
      const norm = `${ch.name.toLowerCase().trim()}_${code}`;
      if (byId.has(ch.id) || byNorm.has(norm)) return;
      const classified = classifyChannelSports({ ...ch, countryCode: code });
      byId.set(ch.id, {
        ...ch,
        countryCode: code,
        sportPrimary: classified.primary,
        sportTags: classified.tags,
      });
      byNorm.add(norm);
    };

    // Priority 1: Firestore & curated official sports broadcasters
    for (const ch of channels) {
      if (isSportsChannel(ch)) {
        add(ch);
      }
    }

    // Priority 2: Full global IPTV-org sports catalog across all countries
    for (const ch of sportsChannels) add(ch);

    const list = Array.from(byId.values());
    // Sort: verified online → active Firestore servers → public candidate streams → name
    list.sort((a, b) => {
      const srvA = (serversByChannel[a.id] || []).filter((s) => s.isActive && s.streamUrl.trim()).length;
      const srvB = (serversByChannel[b.id] || []).filter((s) => s.isActive && s.streamUrl.trim()).length;
      const scoreA = (a.status === 'online' ? 100 : 0) + (srvA > 0 ? 50 : 0) + ((a.candidateStreamCount || 0) > 0 ? 20 : 0) + (a.logoUrl ? 2 : 0);
      const scoreB = (b.status === 'online' ? 100 : 0) + (srvB > 0 ? 50 : 0) + ((b.candidateStreamCount || 0) > 0 ? 20 : 0) + (b.logoUrl ? 2 : 0);
      return scoreB - scoreA || (b.candidateStreamCount || 0) - (a.candidateStreamCount || 0) || a.name.localeCompare(b.name);
    });
    return list;
  }, [channels, sportsChannels, serversByChannel]);

  const playableSportsCount = useMemo(
    () =>
      allMergedSports.filter((ch) => {
        const hasSrv = (serversByChannel[ch.id] || []).some((s) => s.isActive && s.streamUrl.trim());
        return hasSrv || ch.status === 'online' || (ch.candidateStreamCount || 0) > 0;
      }).length,
    [allMergedSports, serversByChannel],
  );

  // Base list filtered by region/country/playable/search (before sport tab), used for accurate per-sport counts
  const baseFilteredSports = useMemo(() => {
    const regionDef = REGION_FILTERS.find((r) => r.id === selectedRegion);
    const q = searchQuery.trim().toLowerCase();

    return allMergedSports.filter((ch) => {
      const code = (ch.countryCode || COUNTRY_CODE_BY_ID[ch.countryId] || 'INT').toUpperCase();
      if (playableOnly) {
        const hasSrv = (serversByChannel[ch.id] || []).some((s) => s.isActive && s.streamUrl.trim());
        if (!hasSrv && ch.status !== 'online' && (ch.candidateStreamCount || 0) === 0) return false;
      }
      if (selectedCountryCode !== 'ALL' && code !== selectedCountryCode) {
        return false;
      }
      if (selectedCountryCode === 'ALL' && regionDef && regionDef.codes.length > 0 && !regionDef.codes.includes(code)) {
        return false;
      }
      if (q) {
        const hay = `${ch.name} ${ch.broadcaster} ${ch.description} ${ch.countryName} ${code} ${ch.sportPrimary} ${ch.sportTags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allMergedSports, serversByChannel, selectedRegion, selectedCountryCode, searchQuery, playableOnly]);

  const sportCounts = useMemo(() => {
    const counts: Record<SportCategoryId, number> = {
      cricket: 0,
      football: 0,
      tennis: 0,
      basketball: 0,
      motorsports: 0,
      combat: 0,
      rugby: 0,
      other: 0,
    };
    for (const ch of baseFilteredSports) {
      for (const tag of ch.sportTags) {
        counts[tag] += 1;
      }
    }
    return counts;
  }, [baseFilteredSports]);

  // Filtered list when a specific sport tab is chosen
  const filteredSports = useMemo(() => {
    if (selectedSport === 'all') return baseFilteredSports;
    const sportId = selectedSport as SportCategoryId;
    return baseFilteredSports.filter((ch) => ch.sportTags.includes(sportId) || ch.sportPrimary === sportId);
  }, [baseFilteredSports, selectedSport]);

  // Grouped view when "All Sports" is active and user isn't typing a search query
  const showGroupedSections = selectedSport === 'all' && !searchQuery.trim();

  const groupedSections = useMemo(() => {
    const map = new Map<SportCategoryId, ClassifiedSportChannel[]>();
    for (const meta of SPORT_CATEGORIES) map.set(meta.id, []);
    for (const ch of baseFilteredSports) {
      const bucket = map.get(ch.sportPrimary);
      if (bucket) bucket.push(ch);
    }
    return SPORT_CATEGORIES.map((meta) => ({
      meta,
      items: map.get(meta.id) || [],
    })).filter((g) => g.items.length > 0);
  }, [baseFilteredSports]);

  const selectSportTab = (sportId: string) => {
    setSelectedSport(sportId);
    const next: Record<string, string> = { tab: 'channels' };
    if (sportId !== 'all') next.sport = sportId;
    setSearchParams(next, { replace: true });
  };

  const handleRefreshAllSports = async () => {
    setDiscoveryNote(null);
    const count = await loadSportsDiscovery(true);
    setDiscoveryNote(
      count > 0
        ? `Refreshed ${count.toLocaleString()} sports channels sorted into Cricket, Football, Tennis, Basketball, Motorsports, Combat, Rugby & Other Sports.`
        : 'Unable to refresh sports channels right now.',
    );
  };

  const handleToggleFavorite = async (ch: Channel) => {
    if (!user) {
      navigate('/login');
      return;
    }
    try {
      await toggleFavorite(ch);
    } catch {
      // handled silently
    }
  };

  const activeSportMeta =
    selectedSport !== 'all' ? SPORT_CATEGORY_BY_ID[selectedSport as SportCategoryId] : null;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-5 pb-12 space-y-6">
      {/* Header */}
      <div className="rounded-2xl bg-[#08132b] border border-[#1a2d5a] p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-cyan-400 text-xs font-semibold uppercase tracking-wider">
            <Trophy className="w-4 h-4" />
            Cricket, Football &amp; Global Sports Hub
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">
            Sports Channels by Category ({allMergedSports.length.toLocaleString()})
          </h1>
          <p className="text-xs sm:text-sm text-slate-300 max-w-2xl">
            Every sports channel and stream server is organized separately into{' '}
            <strong className="text-emerald-300">Cricket</strong>,{' '}
            <strong className="text-sky-300">Football</strong>, and other sports across{' '}
            <strong className="text-white">{sportsCountries.length || 'all'}</strong> countries —{' '}
            <strong className="text-cyan-300">{playableSportsCount.toLocaleString()}</strong> ready to play.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            onClick={() => void handleRefreshAllSports()}
            disabled={sportsLoading}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-[#040711] text-xs font-semibold disabled:opacity-60 cursor-pointer whitespace-nowrap"
          >
            {sportsLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            Refresh All Sports ({globalSportsCount > 0 ? globalSportsCount.toLocaleString() : 'All'})
          </button>
          {isAdmin && (
            <Link
              to="/admin/import"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0d1d3d] border border-cyan-500/35 hover:bg-[#142a56] text-cyan-200 text-xs font-semibold whitespace-nowrap"
            >
              Verify Streams
            </Link>
          )}
        </div>
      </div>

      {/* Mode Switcher: Live Matches & Scores | Sports TV Channels */}
      <div className="grid grid-cols-2 gap-2.5">
        <button
          onClick={() => {
            setActiveTab('matches');
            setSearchParams({ tab: 'matches' }, { replace: true });
          }}
          className={`flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-xs sm:text-sm font-semibold border transition-colors cursor-pointer ${
            activeTab === 'matches'
              ? 'bg-rose-500/15 border-rose-400/70 text-rose-100'
              : 'bg-[#081022] border-[#1a2b52] text-slate-300 hover:border-rose-500/40'
          }`}
        >
          <Radio className={`w-4 h-4 ${activeTab === 'matches' ? 'text-rose-400 animate-pulse' : 'text-rose-400'}`} />
          Live Matches &amp; Scores
        </button>
        <button
          onClick={() => {
            setActiveTab('channels');
            const next: Record<string, string> = { tab: 'channels' };
            if (selectedSport !== 'all') next.sport = selectedSport;
            setSearchParams(next, { replace: true });
          }}
          className={`flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-xs sm:text-sm font-semibold border transition-colors cursor-pointer ${
            activeTab === 'channels'
              ? 'bg-cyan-500/20 border-cyan-400 text-cyan-100'
              : 'bg-[#081022] border-[#1a2b52] text-slate-300 hover:border-cyan-500/40'
          }`}
        >
          <Tv className="w-4 h-4 text-cyan-400" />
          Sports TV Channels ({allMergedSports.length.toLocaleString()})
        </button>
      </div>

      {activeTab === 'matches' ? (
        <div className="space-y-4">
          <div className="flex items-start gap-2.5 px-4 py-3 rounded-xl bg-[#09152f] border border-[#192c54] text-xs text-slate-300">
            <ShieldCheck className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
            <span>
              Real-time scores, clubs, international tours, and today&apos;s schedules across Cricket, Football, Basketball, Tennis, Rugby, Formula 1, MMA, Hockey, and NFL. Tap <strong>Watch Channels</strong> on any sport to jump straight to that sport&apos;s TV channels and servers.
            </span>
          </div>
          <LiveMatchesSection
            onSelectWatchSport={(sportId) => {
              const mapped = sportId in SPORT_CATEGORY_BY_ID ? sportId : 'other';
              setSelectedSport(mapped);
              setPlayableOnly(true);
              setActiveTab('channels');
              setSearchParams({ tab: 'channels', sport: mapped }, { replace: true });
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        </div>
      ) : (
        <>
          {/* Dedicated Cricket / Football / Other Sports Quick Server Downloads */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[#09152f] border border-[#192c54] text-xs text-slate-300">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
              <span>
                Channels &amp; stream servers are separated by sport. Paid/DRM networks (Star Sports, Sky Sports, SuperSport, A Sports) open their official site when no free public stream is available.
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <a
                href="/api/tv/playlist.m3u?group=cricket&download=1"
                download="ssm-tv-cricket.m3u"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-200 font-semibold transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                🏏 Cricket Servers (.m3u)
              </a>
              <a
                href="/api/tv/playlist.m3u?group=football&download=1"
                download="ssm-tv-football.m3u"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-200 font-semibold transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                ⚽ Football Servers (.m3u)
              </a>
              <a
                href="/api/tv/playlist.m3u?group=other-sports&download=1"
                download="ssm-tv-other-sports.m3u"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0d1d3d] hover:bg-[#142a56] border border-[#223b6e] text-slate-200 font-medium transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                🏆 Other Sports (.m3u)
              </a>
            </div>
          </div>

          {sportsLoading && sportsChannels.length === 0 && (
            <div className="flex items-center gap-2.5 px-4 py-3 rounded-xl bg-cyan-500/10 border border-cyan-500/25 text-xs text-cyan-200">
              <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
              Loading &amp; categorizing all sports channels into Cricket, Football &amp; other sports...
            </div>
          )}

          {discoveryNote && (
            <div className="rounded-xl bg-cyan-500/10 border border-cyan-500/25 px-4 py-2.5 text-xs text-cyan-200">
              {discoveryNote}
            </div>
          )}

          {/* Sport Filter Row with Live Counts + Ready to Play Toggle */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
            <button
              onClick={() => setPlayableOnly((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                playableOnly
                  ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                  : 'bg-[#081022] border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/10'
              }`}
            >
              <Radio className="w-3.5 h-3.5" />
              Ready to Play ({playableSportsCount})
            </button>

            <button
              onClick={() => selectSportTab('all')}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                selectedSport === 'all'
                  ? 'bg-cyan-500 text-[#040711] border-cyan-400'
                  : 'bg-[#081022] border-[#18274a] text-slate-300 hover:border-cyan-500/40'
              }`}
            >
              All Sports ({baseFilteredSports.length})
            </button>

            {SPORT_CATEGORIES.map((sport) => (
              <button
                key={sport.id}
                onClick={() => selectSportTab(sport.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  selectedSport === sport.id
                    ? 'bg-cyan-500 text-[#040711] border-cyan-400'
                    : 'bg-[#081022] border-[#18274a] text-slate-300 hover:border-cyan-500/40'
                }`}
              >
                <span aria-hidden="true">{sport.icon}</span>
                <span>{sport.shortLabel}</span>
                <span className={`tabular-nums ${selectedSport === sport.id ? 'text-[#040711]/80' : 'text-slate-400'}`}>
                  ({sportCounts[sport.id]})
                </span>
              </button>
            ))}
          </div>

          {/* Search + All Countries Dropdown + Quick Region Chips */}
          <div className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <div className="relative md:col-span-8">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search Cricket, Football, Willow, FIFA+, beIN, T Sports, FOX Sports, Tennis..."
                  className="w-full pl-10 pr-9 py-2.5 rounded-xl bg-[#081022] border border-[#172546] focus:border-cyan-500 focus:outline-none text-sm text-white placeholder:text-slate-500"
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="p-1 text-slate-400 hover:text-white absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              <select
                value={selectedCountryCode}
                onChange={(e) => {
                  setSelectedCountryCode(e.target.value);
                  if (e.target.value !== 'ALL') setSelectedRegion('all');
                }}
                aria-label="Filter sports by country"
                className="md:col-span-4 px-3.5 py-2.5 rounded-xl bg-[#081022] border border-[#172546] focus:border-cyan-500 focus:outline-none text-sm text-slate-100 cursor-pointer"
              >
                <option value="ALL">All Countries ({sportsCountries.length || 'All'})</option>
                {sportsCountries.map((c) => (
                  <option key={c.code} value={c.code}>
                    {countryCodeToFlag(c.code)} {c.name} — {c.total} ({c.withStreams} stream{c.withStreams === 1 ? '' : 's'})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
              {REGION_FILTERS.map((reg) => (
                <button
                  key={reg.id}
                  onClick={() => {
                    setSelectedRegion(reg.id);
                    setSelectedCountryCode('ALL');
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    selectedCountryCode === 'ALL' && selectedRegion === reg.id
                      ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                      : 'bg-[#081022] border-[#1a2b52] text-slate-300 hover:border-[#2a4278]'
                  }`}
                >
                  <span aria-hidden="true">{reg.flag}</span>
                  <span>{reg.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Results Count / Reset */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
            <span>
              {showGroupedSections ? (
                <>
                  Grouped into <strong className="text-white">{groupedSections.length}</strong> sport sections ({baseFilteredSports.length.toLocaleString()} channels)
                </>
              ) : (
                <>
                  Showing <strong className="text-white tabular-nums">{Math.min(visibleCount, filteredSports.length)}</strong> of{' '}
                  <strong className="text-white tabular-nums">{filteredSports.length.toLocaleString()}</strong>{' '}
                  {activeSportMeta ? `${activeSportMeta.label} ` : ''}channels
                </>
              )}
            </span>
            {(selectedSport !== 'all' || selectedRegion !== 'all' || selectedCountryCode !== 'ALL' || searchQuery || playableOnly) && (
              <button
                onClick={() => {
                  selectSportTab('all');
                  setSelectedRegion('all');
                  setSelectedCountryCode('ALL');
                  setSearchQuery('');
                  setPlayableOnly(false);
                }}
                className="text-cyan-400 hover:text-cyan-300 font-medium cursor-pointer"
              >
                Reset filters
              </button>
            )}
          </div>

          {/* Sport Sections (Grouped View) OR Filtered Sport Grid */}
          {baseFilteredSports.length === 0 || (!showGroupedSections && filteredSports.length === 0) ? (
            <div className="rounded-2xl bg-[#081022] border border-[#162344] p-12 text-center space-y-2">
              <Globe className="w-8 h-8 text-slate-500 mx-auto" />
              <p className="font-display font-semibold text-white">No matching sports channels</p>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Try switching countries, clearing the search term, or turning off Ready to Play to see all broadcasters.
              </p>
            </div>
          ) : showGroupedSections ? (
            <div className="space-y-8">
              {groupedSections.map(({ meta, items }) => {
                const sectionReady = items.filter((ch) => {
                  const hasSrv = (serversByChannel[ch.id] || []).some((s) => s.isActive && s.streamUrl.trim());
                  return hasSrv || ch.status === 'online' || (ch.candidateStreamCount || 0) > 0;
                }).length;

                return (
                  <section key={meta.id} className="space-y-3.5">
                    <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#162344] pb-2.5">
                      <div className="space-y-0.5">
                        <h2 className="font-display text-lg sm:text-xl font-bold text-white flex items-center gap-2">
                          <span aria-hidden="true">{meta.icon}</span>
                          <span>{meta.label} Channels</span>
                          <span className="text-xs font-semibold text-cyan-300 bg-cyan-500/15 border border-cyan-500/30 px-2 py-0.5 rounded-full tabular-nums">
                            {items.length}
                          </span>
                          {sectionReady > 0 && (
                            <span className="text-[11px] font-medium text-emerald-300 tabular-nums">
                              · {sectionReady} ready
                            </span>
                          )}
                        </h2>
                        <p className="text-xs text-slate-400">{meta.description}</p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="hidden sm:inline text-[11px] text-slate-400">
                          Uses <strong className="text-slate-200">{meta.serverLabel}s</strong>
                        </span>
                        <button
                          onClick={() => selectSportTab(meta.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0d1d3d] hover:bg-[#142b57] border border-cyan-500/35 text-cyan-200 text-xs font-semibold cursor-pointer whitespace-nowrap"
                        >
                          View all {meta.shortLabel}
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
                      {items.slice(0, SECTION_PREVIEW_COUNT).map((ch) => {
                        const activeSrv = (serversByChannel[ch.id] || []).filter(
                          (s) => s.isActive && s.streamUrl.trim().length > 0,
                        ).length;
                        const code = ch.countryCode || COUNTRY_CODE_BY_ID[ch.countryId] || 'INT';
                        return (
                          <ChannelCard
                            key={ch.id}
                            channel={ch}
                            countryCode={code}
                            activeServerCount={activeSrv}
                            isFavorite={favoriteIds.has(ch.id)}
                            onToggleFavorite={(c) => void handleToggleFavorite(c)}
                          />
                        );
                      })}
                    </div>

                    {items.length > SECTION_PREVIEW_COUNT && (
                      <div className="flex justify-center">
                        <button
                          onClick={() => selectSportTab(meta.id)}
                          className="px-5 py-2 rounded-xl bg-[#081022] hover:bg-[#0f1f40] border border-[#1d325e] text-cyan-300 text-xs font-semibold cursor-pointer"
                        >
                          See all {items.length} {meta.label} channels →
                        </button>
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          ) : (
            <div className="space-y-5">
              {activeSportMeta && (
                <div className="rounded-xl bg-[#08132b] border border-[#1a2f5c] p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
                      <span aria-hidden="true">{activeSportMeta.icon}</span>
                      {activeSportMeta.label} Channels &amp; {activeSportMeta.serverLabel}s
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">{activeSportMeta.description}</p>
                  </div>
                  {activeSportMeta.playlistGroup && (
                    <a
                      href={`/api/tv/playlist.m3u?group=${activeSportMeta.playlistGroup}&download=1`}
                      download={`ssm-tv-${activeSportMeta.playlistGroup}.m3u`}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-200 text-xs font-semibold whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download {activeSportMeta.shortLabel} Playlist (.m3u)
                    </a>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
                {filteredSports.slice(0, visibleCount).map((ch) => {
                  const activeSrv = (serversByChannel[ch.id] || []).filter(
                    (s) => s.isActive && s.streamUrl.trim().length > 0,
                  ).length;
                  const code = ch.countryCode || COUNTRY_CODE_BY_ID[ch.countryId] || 'INT';
                  return (
                    <ChannelCard
                      key={ch.id}
                      channel={ch}
                      countryCode={code}
                      activeServerCount={activeSrv}
                      isFavorite={favoriteIds.has(ch.id)}
                      onToggleFavorite={(c) => void handleToggleFavorite(c)}
                    />
                  );
                })}
              </div>

              {filteredSports.length > visibleCount && (
                <div className="flex justify-center pt-1">
                  <button
                    onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}
                    className="px-6 py-2.5 rounded-xl bg-[#0d1d3d] hover:bg-[#142b57] border border-cyan-500/35 text-cyan-200 text-xs font-semibold cursor-pointer"
                  >
                    Load More {activeSportMeta ? activeSportMeta.shortLabel : 'Sports'} Channels ({(filteredSports.length - visibleCount).toLocaleString()} remaining)
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};
