import React, { useState } from 'react';
import { DEFAULT_APP_LOGO } from '../types/tv';

interface BrandLogoProps {
  logoUrl?: string;
  name?: string;
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({
  logoUrl,
  name = 'SSM TV',
  size = 'md',
  showWordmark = true,
}) => {
  const [failed, setFailed] = useState(false);
  const resolvedUrl = !failed ? logoUrl || DEFAULT_APP_LOGO : '';

  const dim =
    size === 'sm' ? 'w-8 h-8 rounded-lg' : size === 'lg' ? 'w-14 h-14 rounded-2xl' : 'w-9 h-9 rounded-xl';
  const textSize =
    size === 'sm' ? 'text-base' : size === 'lg' ? 'text-2xl' : 'text-lg';

  return (
    <span className="inline-flex items-center gap-2.5 shrink-0 whitespace-nowrap select-none">
      {resolvedUrl ? (
        <img
          src={resolvedUrl}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className={`${dim} object-cover border border-cyan-500/25 bg-[#060b18] shrink-0`}
        />
      ) : (
        <span
          className={`${dim} bg-gradient-to-br from-cyan-500 to-blue-600 flex items-center justify-center font-display font-bold text-[#040711] shrink-0`}
        >
          SSM
        </span>
      )}
      {showWordmark && (
        <span className={`${textSize} font-display font-bold tracking-tight text-white whitespace-nowrap`}>
          {name}
        </span>
      )}
    </span>
  );
};
