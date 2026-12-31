import React from 'react';
import { Link } from 'react-router-dom';
import { Star, Trash2, Tv } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCatalog } from '../context/CatalogContext';
import { ChannelLogo } from '../components/ChannelLogo';

export const FavoritesPage: React.FC = () => {
  const { user } = useAuth();
  const { favorites, channels, toggleFavorite } = useCatalog();

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-[#14203d] pb-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white flex items-center gap-2.5">
            <Star className="w-6 h-6 text-amber-400 fill-current" />
            Pinned Favorites
          </h1>
          <p className="text-sm text-slate-400 mt-1 tabular-nums">
            {favorites.length} pinned channel{favorites.length !== 1 ? 's' : ''}
            {!user && ' · Saved on this device'}
          </p>
        </div>

        {!user && (
          <Link
            to="/login"
            className="text-xs font-medium text-cyan-400 hover:text-cyan-300 self-start sm:self-auto"
          >
            Sign in to sync across devices →
          </Link>
        )}
      </div>

      {favorites.length === 0 ? (
        <div className="rounded-2xl bg-[#081022] border border-[#162344] p-12 text-center space-y-3">
          <Tv className="w-8 h-8 text-slate-500 mx-auto" />
          <p className="text-base font-medium text-white">No pinned channels yet</p>
          <p className="text-sm text-slate-400">Tap the star icon on any channel to keep it at the top.</p>
          <Link
            to="/"
            className="inline-flex mt-2 px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#040711] font-semibold text-xs"
          >
            Browse Channels
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {favorites.map((fav) => {
            const fullChannel = channels.find((c) => c.id === fav.channelId);
            return (
              <div
                key={fav.id}
                className="bg-[#081022] border border-[#162344] rounded-xl p-4 flex items-center justify-between gap-3"
              >
                <Link to={`/channel/${fav.channelId}`} className="flex items-center gap-3 min-w-0 flex-1">
                  <ChannelLogo name={fav.channelName} logoUrl={fav.logoUrl} size="md" />
                  <div className="min-w-0">
                    <h3 className="font-display font-semibold text-white truncate">{fav.channelName}</h3>
                    <p className="text-xs text-slate-400 truncate mt-0.5">
                      {fav.countryName || ''} {fav.categoryName ? `· ${fav.categoryName}` : ''}
                    </p>
                  </div>
                </Link>
                {fullChannel && (
                  <button
                    onClick={() => void toggleFavorite(fullChannel)}
                    title="Remove favorite"
                    aria-label={`Remove ${fav.channelName}`}
                    className="p-2 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
