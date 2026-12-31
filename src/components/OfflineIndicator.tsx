import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-20 lg:bottom-5 left-4 z-50 inline-flex items-center gap-2 rounded-lg bg-amber-500/95 text-[#040711] px-3.5 py-2 text-xs font-semibold shadow-xl">
      <WifiOff className="w-4 h-4" />
      <span>Offline mode — cached directory shown</span>
    </div>
  );
};
