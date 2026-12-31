import React, { useEffect, useState } from 'react';
import { DEFAULT_APP_LOGO } from '../types/tv';

interface SplashScreenProps {
  appName: string;
  logoUrl?: string;
  onFinish: () => void;
}

export const SplashScreen: React.FC<SplashScreenProps> = ({ appName, logoUrl, onFinish }) => {
  const [exiting, setExiting] = useState(false);

  useEffect(() => {
    const exitTimer = setTimeout(() => setExiting(true), 850);
    const doneTimer = setTimeout(() => onFinish(), 1200);
    return () => {
      clearTimeout(exitTimer);
      clearTimeout(doneTimer);
    };
  }, [onFinish]);

  return (
    <div
      onClick={() => {
        setExiting(true);
        setTimeout(onFinish, 180);
      }}
      className={`fixed inset-0 z-[100] bg-[#040711] flex flex-col items-center justify-center transition-opacity duration-300 cursor-pointer ${
        exiting ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      <div className="relative flex items-center justify-center mb-6">
        <div className="absolute w-28 h-28 rounded-3xl border border-cyan-500/30 animate-ssm-pulse-ring" />
        <img
          src={logoUrl || DEFAULT_APP_LOGO}
          alt={appName}
          referrerPolicy="no-referrer"
          className="relative w-20 h-20 rounded-2xl object-cover border border-cyan-400/30 shadow-2xl shadow-cyan-950/60"
        />
      </div>
      <h1 className="font-display text-3xl font-bold tracking-tight text-white">{appName}</h1>
      <p className="mt-2 text-xs tracking-wider text-slate-400">Live Television Directory</p>
      <div className="mt-6 w-36 h-0.5 bg-[#13203d] rounded-full overflow-hidden">
        <div className="h-full w-1/2 bg-gradient-to-r from-cyan-400 to-blue-500 rounded-full animate-[ssm-shimmer_1s_ease-in-out_infinite]" />
      </div>
    </div>
  );
};
