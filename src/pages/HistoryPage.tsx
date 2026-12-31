import React from 'react';
import { Link } from 'react-router-dom';
import { Clock, Trash2, Tv } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCatalog } from '../context/CatalogContext';
import { ChannelLogo } from '../components/ChannelLogo';

export const HistoryPage: React.FC = () => {
  const { user } = useAuth();
  const { watchHistory, removeHistoryItem } = useCatalog();

  if (!user) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <Clock className="w-10 h-10 text-cyan-400 mx-auto" />
        <h1 className="font-display text-2xl font-bold text-white">Recently Watched</h1>
        <p className="text-sm text-slate-400">
          Sign in to track your recently watched channels securely across sessions.
        </p>
        <Link
          to="/login"
          className="inline-flex items-center px-5 py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#040711] font-semibold text-sm"
        >
          Sign In
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="border-b border-[#14203d] pb-4">
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">Recently Watched</h1>
        <p className="text-sm text-slate-400 mt-1 tabular-nums">
          {watchHistory.length} channel{watchHistory.length !== 1 ? 's' : ''} in your history
        </p>
      </div>

      {watchHistory.length === 0 ? (
        <div className="rounded-2xl bg-[#081022] border border-[#162344] p-12 text-center space-y-3">
          <Tv className="w-8 h-8 text-slate-500 mx-auto" />
          <p className="text-base font-medium text-white">Your watch history is empty</p>
          <p className="text-sm text-slate-400">Channels appear here when you play a configured live stream.</p>
          <Link
            to="/"
            className="inline-flex mt-2 px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#040711] font-semibold text-xs"
          >
            Browse Channels
          </Link>
        </div>
      ) : (
        <div className="bg-[#081022] border border-[#162344] rounded-2xl divide-y divide-[#121f3d]">
          {watchHistory.map((item) => {
            const ts = (item.watchedAt as { toDate?: () => Date })?.toDate?.();
            return (
              <div key={item.id} className="p-4 flex items-center justify-between gap-4">
                <Link to={`/channel/${item.channelId}`} className="flex items-center gap-3.5 min-w-0 flex-1">
                  <ChannelLogo name={item.channelName} logoUrl={item.logoUrl} size="md" />
                  <div className="min-w-0">
                    <h3 className="font-display font-semibold text-white truncate">{item.channelName}</h3>
                    <p className="text-xs text-slate-400 truncate mt-0.5">
                      {item.countryName || ''} {item.categoryName ? `· ${item.categoryName}` : ''}
                      {item.lastServerSlot ? ` · Server ${item.lastServerSlot}` : ''}
                      {ts ? ` · ${ts.toLocaleDateString()}` : ''}
                    </p>
                  </div>
                </Link>
                <button
                  onClick={() => void removeHistoryItem(item.id)}
                  title="Remove from history"
                  aria-label={`Remove ${item.channelName} from history`}
                  className="p-2 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
