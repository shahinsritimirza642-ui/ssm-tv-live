import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import {
  ChevronRight,
  Globe,
  Loader2,
  Play,
  Radio,
  Search,
  Star,
  Tv,
  X,
} from 'lucide-react';
import { useCatalog } from '../context/CatalogContext';
import { COUNTRY_CODE_BY_ID, countryCodeToFlag } from '../lib/countryFlags';
import { consumeSavedScroll, saveListScrollAndUrl } from '../lib/navigationState';
import { isSportsChannel } from '../lib/sportCategories';
import type { Channel } from '../types/tv';
import { PlayZChannelTile } from '../components/ChannelCard';
import { LiveTabPanel } from '../components/LiveTabPanel';
import type { LiveMatch } from '../components/LiveMatchesSection';

type PlayZTab = 'channels' | 'events' | 'favorites';

interface QuickFilterItem {
  id: string;
  label: string;
  country?: string;
  cat?: string;
  q?: string;
  ready?: boolean;
}

const QUICK_FILTERS: QuickFilterItem[] = [
  { id: 'all', label: 'All' },
  { id: 'ready', label: 'Play Ready', ready: true },
  { id: 'bangladesh', label: '🇧🇩 Bangladesh', country: 'bangladesh' },
  { id: 'kolkata', label: 'Kolkata Bangla', country: 'india', q: 'Bengali' },
  { id: 'india', label: '🇮🇳 India', country: 'india' },
  { id: 'sports', label: 'Sports', cat: 'sports' },
  { id: 'news', label: 'News', cat: 'news' },
  { id: 'movies', label: 'Movies', cat: 'movies' },
  { id: 'kids', label: 'Kids', cat: 'kids' },
  { id: 'entertainment', label: 'Entertainment', cat: 'entertainment' },
  { id: 'islamic', label: 'Islamic', cat: 'islamic' },
];

export const HomePage: React.FC = () => {
  const {
    countries,
    categories,
    channels,
    sportsChannels,
    serversByChannel,
    favoriteIds,
    loading,
    allCatalogCountries,
    loadCountryDiscovery,
    loadSportsDiscovery,
    toggleFavorite,
  } = useCatalog();

  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();

  const urlTab = searchParams.get('tab');
  const urlCat = (searchParams.get('cat') || searchParams.get('category') || '').trim().toLowerCase();
  const urlCountry = (searchParams.get('country') || '').trim().toLowerCase();
  const urlLiveOnly = searchParams.get('live') === '1';
  const urlReadyOnly = searchParams.get('ready') === '1';
  const urlQuery = searchParams.get('q') || '';

  const activeTab: PlayZTab =
    urlTab === 'live' || urlTab === 'events'
      ? 'events'
      : urlTab === 'favorites'
        ? 'favorites'
        : 'channels';

  const [searchQuery, setSearchQuery] = useState(urlQuery);
  const [visibleLimit, setVisibleLimit] = useState(48);
  const [showAllCountriesModal, setShowAllCountriesModal] = useState(false);
  const [countrySearch, setCountrySearch] = useState('');
  const [loadingCountryCode, setLoadingCountryCode] = useState<string | null>(null);
  const [liveMatches, setLiveMatches] = useState<LiveMatch[]>([]);
  const [liveMatchCount, setLiveMatchCount] = useState(0);
  const scrollRestoredRef = useRef(false);

  const updateUrlFilters = useCallback(
    (patch: {
      cat?: string | null;
      country?: string | null;
      tab?: string | null;
      live?: boolean | null;
      ready?: boolean | null;
      q?: string | null;
    }) => {
      const next = new URLSearchParams(searchParams);
      next.delete('category');
      if (patch.cat !== undefined) {
        if (!patch.cat || patch.cat === 'all') next.delete('cat');
        else next.set('cat', patch.cat);
      }
      if (patch.country !== undefined) {
        if (!patch.country || patch.country === 'all') next.delete('country');
        else next.set('country', patch.country);
      }
      if (patch.tab !== undefined) {
        if (!patch.tab) next.delete('tab');
        else next.set('tab', patch.tab);
      }
      if (patch.live !== undefined) {
        if (patch.live) next.set('live', '1');
        else next.delete('live');
      }
      if (patch.ready !== undefined) {
        if (patch.ready) next.set('ready', '1');
        else next.delete('ready');
      }
      if (patch.q !== undefined) {
        if (!patch.q) next.delete('q');
        else next.set('q', patch.q);
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  useEffect(() => {
    setSearchQuery(urlQuery);
  }, [urlQuery]);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed === urlQuery.trim()) return;
    const t = window.setTimeout(() => {
      updateUrlFilters({ q: trimmed || null });
    }, 280);
    return () => window.clearTimeout(t);
  }, [searchQuery, urlQuery, updateUrlFilters]);

  useEffect(() => {
    if (urlCat === 'sports') {
      void loadSportsDiscovery(false);
    }
  }, [urlCat, loadSportsDiscovery]);

  useEffect(() => {
    if (scrollRestoredRef.current || (loading && channels.length === 0)) return;
    const saved = consumeSavedScroll(`${location.pathname}${location.search}`);
    if (saved !== null) {
      scrollRestoredRef.current = true;
      window.requestAnimationFrame(() => window.scrollTo({ top: saved, behavior: 'auto' }));
    } else {
      scrollRestoredRef.current = true;
    }
  }, [loading, channels.length, location.pathname, location.search]);

  useEffect(() => {
    saveListScrollAndUrl(`${location.pathname}${location.search}`);
  }, [location.pathname, location.search]);

  useEffect(() => {
    setVisibleLimit(48);
  }, [urlCountry, urlCat, urlLiveOnly, urlReadyOnly, searchQuery, activeTab]);

  // Fetch compact live matches banner + count
  useEffect(() => {
    let active = true;
    const fetchLive = async () => {
      try {
        const res = await fetch('/api/sports/live-matches');
        if (!res.ok) return;
        const data = (await res.json()) as { liveCount?: number; matches?: LiveMatch[] };
        if (!active) return;
        setLiveMatchCount(data.liveCount || 0);
        const list = Array.isArray(data.matches) ? data.matches : [];
        const liveOnlyList = list
          .filter((m) => m.state === 'in')
          .sort((a, b) => (b.sport === 'cricket' ? 2 : 0) - (a.sport === 'cricket' ? 2 : 0));
        setLiveMatches(liveOnlyList.slice(0, 3));
      } catch {
        // silent fallback
      }
    };
    void fetchLive();
    const timer = window.setInterval(() => void fetchLive(), 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const activeCountries = useMemo(() => countries.filter((c) => c.isActive), [countries]);

  const countryCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const ch of channels) {
      if (!ch.isActive) continue;
      map[ch.countryId] = (map[ch.countryId] || 0) + 1;
    }
    return map;
  }, [channels]);

  const getActiveServerCount = useCallback(
    (ch: Channel) =>
      (serversByChannel[ch.id] || []).filter((s) => s.isActive && s.streamUrl.trim().length > 0).length,
    [serversByChannel],
  );

  const rankPlayableFirst = useCallback(
    (list: Channel[]) =>
      [...list].sort((a, b) => {
        const sa =
          getActiveServerCount(a) > 0
            ? 100
            : a.status === 'online'
              ? 80
              : (a.candidateStreamCount || 0) > 0
                ? 40 + Math.min(20, a.candidateStreamCount || 0)
                : 0;
        const sb =
          getActiveServerCount(b) > 0
            ? 100
            : b.status === 'online'
              ? 80
              : (b.candidateStreamCount || 0) > 0
                ? 40 + Math.min(20, b.candidateStreamCount || 0)
                : 0;
        const favA = favoriteIds.has(a.id) ? 150 : 0;
        const favB = favoriteIds.has(b.id) ? 150 : 0;
        return sb + favB - (sa + favA) || a.name.localeCompare(b.name);
      }),
    [getActiveServerCount, favoriteIds],
  );

  const filteredChannels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const sourcePool: Channel[] = (() => {
      if (urlCat !== 'sports') return channels;
      const byId = new Map<string, Channel>();
      for (const ch of channels) {
        if (ch.isActive && isSportsChannel(ch)) byId.set(ch.id, ch);
      }
      for (const ch of sportsChannels) {
        if (ch.isActive && !byId.has(ch.id)) byId.set(ch.id, ch);
      }
      return Array.from(byId.values());
    })();

    const matched = sourcePool.filter((ch) => {
      if (!ch.isActive) return false;
      if (urlLiveOnly && ch.status !== 'online') return false;
      if (urlReadyOnly) {
        if (getActiveServerCount(ch) === 0 && ch.status !== 'online' && (ch.candidateStreamCount || 0) === 0) {
          return false;
        }
      }
      if (urlCountry && urlCountry !== 'all' && ch.countryId !== urlCountry) return false;
      if (urlCat && urlCat !== 'all') {
        if (urlCat === 'sports') {
          if (!isSportsChannel(ch)) return false;
        } else if (urlCat === 'kids') {
          const hay = `${ch.name} ${ch.categoryName}`.toLowerCase();
          if (
            ch.categoryId !== 'kids' &&
            !hay.includes('cartoon') &&
            !hay.includes('nick') &&
            !hay.includes('disney') &&
            !hay.includes('toon')
          ) {
            return false;
          }
        } else if (urlCat === 'islamic') {
          if (ch.categoryId !== 'islamic' && ch.categoryId !== 'religious') return false;
        } else if (ch.categoryId !== urlCat) {
          return false;
        }
      }
      if (q) {
        return (
          ch.name.toLowerCase().includes(q) ||
          ch.countryName.toLowerCase().includes(q) ||
          ch.categoryName.toLowerCase().includes(q) ||
          ch.broadcaster.toLowerCase().includes(q) ||
          ch.language.toLowerCase().includes(q)
        );
      }
      return true;
    });

    return rankPlayableFirst(matched);
  }, [channels, sportsChannels, urlCat, urlCountry, urlLiveOnly, urlReadyOnly, searchQuery, getActiveServerCount, rankPlayableFirst]);

  const favoriteChannels = useMemo(
    () => channels.filter((c) => c.isActive && favoriteIds.has(c.id)),
    [channels, favoriteIds],
  );

  const activeQuickId = useMemo(() => {
    if (urlReadyOnly) return 'ready';
    if (urlCountry === 'india' && urlQuery.toLowerCase() === 'bengali') return 'kolkata';
    if (urlCountry && !urlCat) return urlCountry;
    if (urlCat && !urlCountry) return urlCat;
    if (!urlCountry && !urlCat && !urlLiveOnly && !urlReadyOnly && !urlQuery) return 'all';
    return '';
  }, [urlCountry, urlCat, urlLiveOnly, urlReadyOnly, urlQuery]);

  const handleQuickFilter = async (item: QuickFilterItem) => {
    if (item.id === 'all') {
      setSearchQuery('');
      updateUrlFilters({ tab: null, cat: null, country: null, live: false, ready: false, q: null });
      return;
    }
    setSearchQuery(item.q || '');
    updateUrlFilters({
      tab: null,
      cat: item.cat || null,
      country: item.country || null,
      live: false,
      ready: Boolean(item.ready),
      q: item.q || null,
    });
    if (item.country) {
      const code = COUNTRY_CODE_BY_ID[item.country];
      if (code && /^[A-Z]{2}$/.test(code) && (countryCounts[item.country] || 0) < 8) {
        setLoadingCountryCode(code);
        await loadCountryDiscovery(code);
        setLoadingCountryCode(null);
      }
    }
  };

  const handleSelectCountry = async (countryId: string) => {
    updateUrlFilters({ country: countryId, cat: null, live: false, tab: null });
    setShowAllCountriesModal(false);
    const code = COUNTRY_CODE_BY_ID[countryId];
    if (code && /^[A-Z]{2}$/.test(code) && (countryCounts[countryId] || 0) < 8) {
      setLoadingCountryCode(code);
      await loadCountryDiscovery(code);
      setLoadingCountryCode(null);
    }
  };

  const modalCountries = activeCountries.filter((c) => {
    const q = countrySearch.trim().toLowerCase();
    return !q || c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q);
  });

  const activeCategoryName = urlCat
    ? categories.find((c) => c.id === urlCat)?.name || urlCat
    : '';

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-6 pt-3 pb-10 space-y-4">
      {/* PlayZ TV Top Segmented Switcher + Search Row */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Home Views"
          className="inline-flex items-center p-1 rounded-2xl bg-[#121620] border border-[#22293b] self-start w-full md:w-auto"
        >
          <button
            role="tab"
            aria-selected={activeTab === 'channels'}
            onClick={() => updateUrlFilters({ tab: null })}
            className={`flex-1 md:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap transition-colors cursor-pointer ${
              activeTab === 'channels'
                ? 'bg-rose-600 text-white shadow-sm'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Tv className="w-4 h-4" />
            Live TV
          </button>

          <button
            role="tab"
            aria-selected={activeTab === 'events'}
            onClick={() => updateUrlFilters({ tab: 'live' })}
            className={`flex-1 md:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap transition-colors cursor-pointer ${
              activeTab === 'events'
                ? 'bg-rose-600 text-white shadow-sm'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Radio className="w-4 h-4" />
            Live Events{liveMatchCount > 0 ? ` (${liveMatchCount})` : ''}
          </button>

          <button
            role="tab"
            aria-selected={activeTab === 'favorites'}
            onClick={() => updateUrlFilters({ tab: 'favorites' })}
            className={`flex-1 md:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap transition-colors cursor-pointer ${
              activeTab === 'favorites'
                ? 'bg-amber-500 text-[#090b10] shadow-sm'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Star className={`w-4 h-4 ${activeTab === 'favorites' ? 'fill-current' : ''}`} />
            Saved{favoriteChannels.length > 0 ? ` (${favoriteChannels.length})` : ''}
          </button>
        </div>

        {activeTab !== 'events' && (
          <div className="relative w-full md:w-80 lg:w-96">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search channels, sports, country..."
              aria-label="Search channels"
              className="w-full h-11 pl-10 pr-9 rounded-2xl bg-[#121620] border border-[#22293b] focus:border-rose-500 focus:outline-none text-sm text-white placeholder:text-slate-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="p-1.5 text-slate-400 hover:text-white absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* TAB 1: Live Events */}
      {activeTab === 'events' ? (
        <LiveTabPanel onCountsChange={({ liveCount }) => setLiveMatchCount(liveCount)} />
      ) : activeTab === 'favorites' ? (
        /* TAB 2: Zero-Login Pinned Favorites Grid */
        <section className="space-y-4">
          {favoriteChannels.length === 0 ? (
            <div className="rounded-3xl bg-[#121620] border border-[#22293b] p-12 text-center space-y-3">
              <Star className="w-10 h-10 text-amber-400 mx-auto" />
              <p className="font-display text-lg font-bold text-white">No pinned channels yet</p>
              <p className="text-xs sm:text-sm text-slate-400 max-w-sm mx-auto">
                Tap the star icon on any channel tile to keep your favorite channels right here—no login needed.
              </p>
              <button
                onClick={() => updateUrlFilters({ tab: null })}
                className="px-5 py-2.5 rounded-full bg-rose-600 hover:bg-rose-500 text-white text-xs sm:text-sm font-bold cursor-pointer"
              >
                Browse Live TV
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-2.5 sm:gap-3.5">
              {favoriteChannels.map((ch) => (
                <PlayZChannelTile
                  key={ch.id}
                  channel={ch}
                  activeServerCount={getActiveServerCount(ch)}
                  isFavorite={true}
                  onToggleFavorite={(c) => void toggleFavorite(c)}
                />
              ))}
            </div>
          )}
        </section>
      ) : (
        /* TAB 3: Signature PlayZ TV Channel Directory */
        <div className="space-y-4">
          {/* Compact Live Matches Strip at Top (Only on unfiltered landing!) */}
          {activeQuickId === 'all' && !searchQuery && liveMatches.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center justify-between px-0.5">
                <span className="text-xs font-bold uppercase tracking-wider text-rose-400 flex items-center gap-1.5">
                  <Radio className="w-3.5 h-3.5" />
                  Live Now
                </span>
                <button
                  onClick={() => updateUrlFilters({ tab: 'live' })}
                  className="inline-flex items-center gap-0.5 text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
                >
                  All Events
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {liveMatches.map((match) => {
                  const title =
                    match.teams[0]?.name && match.teams[1]?.name
                      ? `${match.teams[0].name} vs ${match.teams[1].name}`
                      : match.name;
                  const scoreText =
                    match.summary || `${match.teams[0]?.score || ''} ${match.teams[1]?.score || ''}`.trim();
                  const params = new URLSearchParams({
                    id: match.id,
                    sport: match.sport || 'cricket',
                    match: title,
                    ...(match.league ? { league: match.league } : {}),
                    ...(scoreText ? { score: scoreText } : {}),
                  });
                  return (
                    <Link
                      key={match.id}
                      to={`/live-match?${params.toString()}`}
                      className="group bg-[#151925] hover:bg-[#1c2233] border border-[#262e42] hover:border-rose-500/60 rounded-2xl p-3.5 flex items-center justify-between gap-3 transition-colors"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2 text-[10px] font-bold">
                          <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white">LIVE</span>
                          <span className="text-slate-400 truncate">{match.league}</span>
                        </div>
                        <p className="font-display text-sm font-bold text-white truncate">
                          {match.teams[0]?.name || match.name}
                          {match.teams[1]?.name ? ` vs ${match.teams[1].name}` : ''}
                        </p>
                        {(match.summary || match.teams[0]?.score) && (
                          <p className="text-[11px] text-emerald-400 truncate font-medium">
                            {match.summary || `${match.teams[0]?.score || ''} ${match.teams[1]?.score || ''}`.trim()}
                          </p>
                        )}
                      </div>
                      <span className="w-9 h-9 rounded-full bg-rose-600 group-hover:bg-rose-500 text-white flex items-center justify-center shrink-0">
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      </span>
                    </Link>
                  );
                })}
              </div>
            </section>
          )}

          {/* Clean Single-Row Category Pills */}
          <section className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
            {QUICK_FILTERS.map((item) => {
              const active = activeQuickId === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => void handleQuickFilter(item)}
                  className={`px-3.5 py-2 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'bg-white text-[#090b10]'
                      : 'bg-[#121620] hover:bg-[#1a2030] border border-[#22293b] text-slate-200'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}

            <button
              onClick={() => setShowAllCountriesModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold bg-[#121620] hover:bg-[#1a2030] border border-[#2d374e] text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5 text-rose-400" />
              Countries
            </button>
          </section>

          {loadingCountryCode && (
            <div className="flex items-center gap-2 text-xs text-slate-300">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-rose-400" />
              Loading {loadingCountryCode} channels...
            </div>
          )}

          {/* Result Count + Reset when filtered */}
          {(activeQuickId !== 'all' || searchQuery.trim()) && (
            <div className="flex items-center justify-between gap-3 px-0.5 text-xs">
              <span className="text-slate-400 tabular-nums">
                <strong className="text-white">{filteredChannels.length}</strong> channels
                {activeCategoryName ? ` · ${activeCategoryName}` : ''}
                {urlCountry ? ` · ${activeCountries.find((c) => c.id === urlCountry)?.name || urlCountry}` : ''}
              </span>
              <button
                onClick={() => {
                  setSearchQuery('');
                  updateUrlFilters({ tab: null, cat: null, country: null, live: false, ready: false, q: null });
                }}
                className="text-rose-400 hover:text-rose-300 font-semibold cursor-pointer"
              >
                Reset
              </button>
            </div>
          )}

          {/* Signature PlayZ TV 3 / 4 / 6-Column LOGO-TILE GRID */}
          {loading && channels.length === 0 ? (
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-2.5 sm:gap-3.5">
              {Array.from({ length: 18 }).map((_, i) => (
                <div key={i} className="aspect-[4/4.3] rounded-2xl bg-[#121620] border border-[#1f2636] animate-pulse" />
              ))}
            </div>
          ) : filteredChannels.length === 0 ? (
            <div className="rounded-3xl bg-[#121620] border border-[#22293b] p-12 text-center space-y-2.5">
              <Tv className="w-8 h-8 text-slate-500 mx-auto" />
              <p className="font-display font-bold text-white">No channels found</p>
              <p className="text-xs text-slate-400">Try clearing the search or picking another category.</p>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-2.5 sm:gap-3.5">
                {filteredChannels.slice(0, visibleLimit).map((ch) => (
                  <PlayZChannelTile
                    key={ch.id}
                    channel={ch}
                    activeServerCount={getActiveServerCount(ch)}
                    isFavorite={favoriteIds.has(ch.id)}
                    onToggleFavorite={(c) => void toggleFavorite(c)}
                  />
                ))}
              </div>

              {filteredChannels.length > visibleLimit && (
                <div className="flex justify-center pt-2">
                  <button
                    onClick={() => setVisibleLimit((n) => n + 48)}
                    className="px-6 py-2.5 rounded-full bg-[#121620] hover:bg-[#1c2233] border border-[#293247] text-white text-xs sm:text-sm font-semibold cursor-pointer"
                  >
                    Load More ({filteredChannels.length - visibleLimit} left)
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Expandable All Countries Modal */}
      {showAllCountriesModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-2xl bg-[#121620] border border-[#242c40] rounded-3xl overflow-hidden max-h-[85vh] flex flex-col">
            <div className="px-5 py-4 border-b border-[#1f2636] flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
                <Globe className="w-5 h-5 text-rose-400" />
                Countries ({activeCountries.length})
              </h2>
              <button
                onClick={() => setShowAllCountriesModal(false)}
                aria-label="Close"
                className="p-1.5 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 border-b border-[#1f2636]">
              <input
                type="text"
                value={countrySearch}
                onChange={(e) => setCountrySearch(e.target.value)}
                placeholder="Filter countries..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#090b10] border border-[#242c40] text-sm text-white focus:border-rose-500 focus:outline-none"
              />
            </div>

            <div className="p-4 overflow-y-auto space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                {modalCountries.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => void handleSelectCountry(c.id)}
                    className={`flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border text-left text-xs font-medium transition-colors cursor-pointer ${
                      urlCountry === c.id
                        ? 'bg-rose-600/20 border-rose-500 text-white'
                        : 'bg-[#0c0f17] border-[#202738] text-slate-200 hover:border-rose-500/50'
                    }`}
                  >
                    <span className="truncate flex items-center gap-2">
                      <span className="text-base" aria-hidden="true">{countryCodeToFlag(c.code)}</span>
                      <span className="truncate">{c.name}</span>
                    </span>
                    <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                      {countryCounts[c.id] || 0}
                    </span>
                  </button>
                ))}
              </div>

              {allCatalogCountries.length > 0 && (
                <div className="pt-3 border-t border-[#1f2636] space-y-2.5">
                  <p className="text-[11px] text-slate-400 font-medium">
                    Global Directory ({allCatalogCountries.length} regions)
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                    {allCatalogCountries
                      .filter((ac) => {
                        const q = countrySearch.trim().toLowerCase();
                        return !q || ac.name.toLowerCase().includes(q) || ac.code.toLowerCase().includes(q);
                      })
                      .filter((ac) => !activeCountries.some((c) => c.code.toUpperCase() === ac.code.toUpperCase()))
                      .slice(0, 60)
                      .map((ac) => (
                        <button
                          key={ac.code}
                          onClick={async () => {
                            setShowAllCountriesModal(false);
                            setLoadingCountryCode(ac.code);
                            await loadCountryDiscovery(ac.code);
                            setLoadingCountryCode(null);
                            setSearchQuery(ac.name);
                            updateUrlFilters({ country: 'other-countries', q: ac.name, cat: null, tab: null });
                          }}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-[#1d2433] bg-[#0a0d14] text-left text-[11px] text-slate-300 hover:border-rose-500/40 cursor-pointer"
                        >
                          <span className="truncate flex items-center gap-1.5">
                            <span aria-hidden="true">{countryCodeToFlag(ac.code)}</span>
                            <span className="truncate">{ac.name}</span>
                          </span>
                          <span className="font-mono text-[10px] text-slate-500 tabular-nums shrink-0">
                            {ac.channelCount}
                          </span>
                        </button>
                      ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
