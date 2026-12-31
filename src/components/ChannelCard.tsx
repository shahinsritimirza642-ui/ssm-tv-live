import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ExternalLink, Play, Star } from 'lucide-react';
import type { Channel } from '../types/tv';
import { COUNTRY_CODE_BY_ID, countryCodeToFlag } from '../lib/countryFlags';
import { saveListScrollAndUrl } from '../lib/navigationState';
import { formatStatusLabel, sanitizeUrlForHref } from '../lib/validators';
import { ChannelLogo } from './ChannelLogo';
import { useViewerSettings } from '../context/ViewerSettingsContext';
import { SPORT_CATEGORY_BY_ID, classifyChannelSports, isSportsChannel } from '../lib/sportCategories';

interface ChannelCardProps {
  channel: Channel;
  countryCode?: string;
  activeServerCount?: number;
  isFavorite?: boolean;
  onToggleFavorite?: (channel: Channel) => void;
}

export const ChannelCard: React.FC<ChannelCardProps> = React.memo(({
  channel,
  countryCode,
  activeServerCount = 0,
  isFavorite = false,
  onToggleFavorite,
}) => {
  const { settings } = useViewerSettings();
  const location = useLocation();
  const currentUrl = `${location.pathname}${location.search}`;
  const handleOpenChannel = () => saveListScrollAndUrl(currentUrl);
  const isLarge = settings.cardDensity === 'large';
  const code = countryCode || COUNTRY_CODE_BY_ID[channel.countryId] || 'INT';
  const flag = countryCodeToFlag(code);
  const officialUrl = sanitizeUrlForHref(channel.officialWebsiteUrl);
  const sportMeta = isSportsChannel(channel)
    ? SPORT_CATEGORY_BY_ID[classifyChannelSports({ ...channel, countryCode: code }).primary]
    : null;
  const metaLine = sportMeta
    ? `${flag} ${channel.countryName} · ${sportMeta.shortLabel}`
    : `${flag} ${channel.countryName} · ${channel.categoryName}`;

  const hasActiveServer = activeServerCount > 0;
  const hasPublicCandidate = (channel.candidateStreamCount || 0) > 0;
  const canOpenPlayer = hasActiveServer || hasPublicCandidate;
  const isOnline = hasActiveServer && channel.status === 'online';
  const isOffline = channel.status === 'offline' || channel.status === 'error';
  const isProtected = channel.status === 'drm_protected';

  const statusText = isOnline
    ? 'Live Ready'
    : hasActiveServer
      ? `${activeServerCount} Server${activeServerCount > 1 ? 's' : ''}`
      : hasPublicCandidate
        ? `${channel.candidateStreamCount} Stream${(channel.candidateStreamCount || 0) > 1 ? 's' : ''}`
        : isProtected
          ? 'Paid / DRM'
          : isOffline
            ? 'Offline'
            : formatStatusLabel(channel.status);

  const statusClass = isOnline
    ? 'text-emerald-400'
    : hasActiveServer || hasPublicCandidate
      ? 'text-cyan-400'
      : isProtected
        ? 'text-amber-400'
        : isOffline
          ? 'text-rose-400'
          : 'text-slate-400';

  return (
    <div
      className={`group bg-[#091224] hover:bg-[#0f1d3a] border border-[#19294a] hover:border-cyan-400/55 focus-within:ring-2 focus-within:ring-cyan-400/70 rounded-2xl transition-all duration-150 flex flex-col justify-between ${
        isLarge ? 'p-4 gap-3.5' : 'p-3.5 gap-2.5'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <Link
          to={`/channel/${channel.id}`}
          state={{ from: currentUrl }}
          onClick={handleOpenChannel}
          className="flex items-center gap-3 min-w-0 flex-1 rounded-xl focus-visible:outline-none"
        >
          <ChannelLogo name={channel.name} logoUrl={channel.logoUrl} size={isLarge ? 'lg' : 'md'} />
          <div className="min-w-0 flex-1">
            <h3
              className={`font-display font-semibold text-white group-hover:text-cyan-200 transition-colors truncate ${
                isLarge ? 'text-base sm:text-lg' : 'text-sm sm:text-[15px]'
              }`}
            >
              {channel.name}
            </h3>
            <p className="text-xs text-slate-400 truncate mt-0.5">{metaLine}</p>
          </div>
        </Link>

        {onToggleFavorite && (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              onToggleFavorite(channel);
            }}
            aria-label={isFavorite ? `Unpin ${channel.name} from favorites` : `Pin ${channel.name} to favorites`}
            title={isFavorite ? 'Pinned to top' : 'Star to pin at top'}
            className={`w-10 h-10 -mr-1.5 -mt-1.5 rounded-xl flex items-center justify-center transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
              isFavorite
                ? 'text-amber-400 bg-amber-500/10'
                : 'text-slate-500 hover:text-amber-300 hover:bg-white/5'
            }`}
          >
            <Star className={`w-4 h-4 ${isFavorite ? 'fill-current' : ''}`} />
          </button>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#142240]">
        <span
          title={channel.lastError || statusText}
          className={`text-[11px] font-medium whitespace-nowrap tabular-nums ${statusClass}`}
        >
          {statusText}
        </span>

        {canOpenPlayer ? (
          <Link
            to={`/channel/${channel.id}`}
            state={{ from: currentUrl }}
            onClick={handleOpenChannel}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500 hover:text-[#040711] text-xs font-semibold text-cyan-200 whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
          >
            <Play className="w-3 h-3 fill-current" />
            Play
          </Link>
        ) : officialUrl ? (
          <a
            href={officialUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-300 hover:text-cyan-300 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 rounded"
          >
            Official
            <ExternalLink className="w-3 h-3" />
          </a>
        ) : (
          <Link
            to={`/channel/${channel.id}`}
            state={{ from: currentUrl }}
            onClick={handleOpenChannel}
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-400 hover:text-white whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 rounded"
          >
            Details
          </Link>
        )}
      </div>
    </div>
  );
});

ChannelCard.displayName = 'ChannelCard';

export const PlayZChannelTile: React.FC<ChannelCardProps> = React.memo(({
  channel,
  countryCode,
  activeServerCount = 0,
  isFavorite = false,
  onToggleFavorite,
}) => {
  const location = useLocation();
  const currentUrl = `${location.pathname}${location.search}`;
  const handleOpenChannel = () => saveListScrollAndUrl(currentUrl);
  const code = countryCode || COUNTRY_CODE_BY_ID[channel.countryId] || 'INT';
  const flag = countryCodeToFlag(code);
  const hasActive = activeServerCount > 0 || (channel.candidateStreamCount || 0) > 0;
  const isProtected = channel.status === 'drm_protected';
  const isOffline = channel.status === 'offline' || channel.status === 'error';
  const [imgFailed, setImgFailed] = React.useState(false);
  const safeLogo = !imgFailed ? sanitizeUrlForHref(channel.logoUrl) : null;

  return (
    <div className="group relative bg-[#121620] hover:bg-[#191f2e] border border-[#22293b] hover:border-rose-500/60 focus-within:ring-2 focus-within:ring-rose-500 rounded-2xl transition-all duration-150 overflow-hidden">
      <Link
        to={`/channel/${channel.id}`}
        state={{ from: currentUrl }}
        onClick={handleOpenChannel}
        className="flex flex-col items-center p-2.5 sm:p-3 gap-2 focus-visible:outline-none"
      >
        {/* PlayZ Signature Centered Logo Frame */}
        <div className="w-full aspect-[4/3] rounded-xl bg-white/95 flex items-center justify-center p-2.5 overflow-hidden relative shadow-inner">
          {safeLogo ? (
            <img
              src={safeLogo}
              alt={channel.name}
              referrerPolicy="no-referrer"
              loading="lazy"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-contain transition-transform duration-150 group-hover:scale-105"
            />
          ) : (
            <span className="font-display font-bold text-sm sm:text-base text-[#111827] tracking-tight text-center leading-tight line-clamp-2">
              {channel.name.split(/\s+/).slice(0, 2).join(' ')}
            </span>
          )}

          {/* Subtle status text corner tag only when Live or Paid */}
          {hasActive && channel.status === 'online' ? (
            <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[9px] font-bold tracking-wide leading-none">
              LIVE
            </span>
          ) : isProtected ? (
            <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-amber-500 text-black text-[9px] font-bold leading-none">
              PAID
            </span>
          ) : isOffline ? (
            <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 text-[9px] font-bold leading-none">
              OFF
            </span>
          ) : null}
        </div>

        {/* Clean Single-Line Channel Title + Flag */}
        <div className="w-full text-center px-0.5">
          <p className="font-display text-xs sm:text-[13px] font-semibold text-slate-100 group-hover:text-white truncate">
            {channel.name}
          </p>
          <p className="text-[10px] text-slate-400 truncate mt-0.5">
            {flag} {channel.categoryName}
          </p>
        </div>
      </Link>

      {onToggleFavorite && (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onToggleFavorite(channel);
          }}
          aria-label={isFavorite ? `Unpin ${channel.name}` : `Pin ${channel.name}`}
          className={`absolute top-1.5 right-1.5 w-8 h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
            isFavorite
              ? 'bg-[#090b10]/85 text-amber-400'
              : 'bg-[#090b10]/55 text-slate-300 opacity-85 hover:opacity-100 hover:text-amber-300'
          }`}
        >
          <Star className={`w-3.5 h-3.5 ${isFavorite ? 'fill-current' : ''}`} />
        </button>
      )}
    </div>
  );
});

PlayZChannelTile.displayName = 'PlayZChannelTile';
