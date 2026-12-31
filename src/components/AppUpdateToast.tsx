import React, { useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';

export const AppUpdateToast: React.FC = () => {
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;

    let cancelled = false;
    let refreshing = false;

    const onControllerChange = () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);

    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => {
        if (cancelled) return;
        for (const reg of regs) {
          if (reg.waiting) {
            setWaitingWorker(reg.waiting);
            return;
          }
          reg.addEventListener('updatefound', () => {
            const installing = reg.installing;
            if (!installing) return;
            installing.addEventListener('statechange', () => {
              if (installing.state === 'installed' && navigator.serviceWorker.controller) {
                setWaitingWorker(installing);
              }
            });
          });
          void reg.update().catch(() => {});
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
    };
  }, []);

  if (!waitingWorker || dismissed) return null;

  const handleApplyUpdate = () => {
    waitingWorker.postMessage({ type: 'SKIP_WAITING' });
    window.setTimeout(() => window.location.reload(), 600);
  };

  return (
    <div className="fixed top-16 sm:top-20 left-1/2 -translate-x-1/2 z-50 w-[calc(100vw-2rem)] max-w-md rounded-2xl bg-[#0b1b3a] border border-cyan-400/60 shadow-2xl shadow-black/70 px-4 py-3 flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-xs font-bold text-white leading-tight">নতুন আপডেট পাওয়া গেছে!</p>
        <p className="text-[11px] text-cyan-200 truncate">নতুন ডিজাইন ও TV সেটিংস চালু করতে রিলোড করুন।</p>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          onClick={handleApplyUpdate}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#06b6d4] hover:bg-[#22d3ee] text-[#040711] text-xs font-bold cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          আপডেট
        </button>
        <button
          onClick={() => setDismissed(true)}
          aria-label="Dismiss update notice"
          className="p-1 text-slate-400 hover:text-white cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
