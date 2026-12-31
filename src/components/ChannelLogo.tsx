import React, { useState } from 'react';
import { Tv } from 'lucide-react';
import { getChannelMonogram, sanitizeUrlForHref } from '../lib/validators';

interface ChannelLogoProps {
  name: string;
  logoUrl?: string;
  size?: 'sm' | 'md' | 'lg';
}

export const ChannelLogo: React.FC<ChannelLogoProps> = ({ name, logoUrl, size = 'md' }) => {
  const [failed, setFailed] = useState(false);
  const safeSrc = !failed ? sanitizeUrlForHref(logoUrl) : null;

  const boxClass =
    size === 'sm'
      ? 'w-10 h-10 rounded-lg text-xs'
      : size === 'lg'
        ? 'w-16 h-16 rounded-2xl text-base'
        : 'w-12 h-12 rounded-xl text-sm';

  if (safeSrc) {
    return (
      <div className={`${boxClass} bg-[#060b18] border border-[#1a2b52] flex items-center justify-center overflow-hidden shrink-0`}>
        <img
          src={safeSrc}
          alt={name}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setFailed(true)}
          className="w-full h-full object-contain p-1.5"
        />
      </div>
    );
  }

  // Deterministic subtle navy-to-cyan/blue gradient based on name hash
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = (hash * 31 + name.charCodeAt(i)) | 0;
  const variant = Math.abs(hash) % 3;
  const bg =
    variant === 0
      ? 'from-[#0b1f3a] to-[#0a1326] text-cyan-300 border-cyan-500/20'
      : variant === 1
        ? 'from-[#0f1d45] to-[#0a1326] text-blue-300 border-blue-500/20'
        : 'from-[#0a2538] to-[#0b1224] text-sky-300 border-sky-500/20';

  const mono = getChannelMonogram(name);

  return (
    <div
      className={`${boxClass} bg-gradient-to-br ${bg} border flex flex-col items-center justify-center font-display font-semibold tracking-tight shrink-0 select-none`}
      aria-label={name}
    >
      {mono || <Tv className="w-4 h-4" />}
    </div>
  );
};
