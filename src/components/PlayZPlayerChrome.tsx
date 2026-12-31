import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, RefreshCw } from 'lucide-react';
import { getChannelMonogram } from '../lib/validators';

export interface PlayZServerButton {
  id: string;
  label: string;
  sublabel?: string;
}

interface PlayZServerRowProps {
  servers: PlayZServerButton[];
  selectedServerId: string | null;
  onSelectServer: (id: string) => void;
  onReload: () => void;
  reloading?: boolean;
}

export const PlayZServerRow: React.FC<PlayZServerRowProps> = ({
  servers,
  selectedServerId,
  onSelectServer,
  onReload,
  reloading = false,
}) => {
  return (
    <div className="flex items-center gap-2 overflow-x-auto no-scrollbar px-3 sm:px-0 py-2.5 bg-[#090b10]">
      <button
        type="button"
        onClick={onReload}
        aria-label="Reload stream"
        title="Reload stream"
        className="w-9 h-9 rounded-full border border-[#323c56] bg-[#10141f] hover:bg-[#1a2235] text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors active:scale-95"
      >
        <RefreshCw className={`w-4 h-4 ${reloading ? 'animate-spin text-blue-400' : ''}`} />
      </button>

      {servers.map((srv) => {
        const active = srv.id === selectedServerId;
        return (
          <button
            key={srv.id}
            type="button"
            onClick={() => onSelectServer(srv.id)}
            className={`shrink-0 inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              active
                ? 'bg-[#121f38] border-blue-500 text-white'
                : 'bg-[#10141f] hover:bg-[#171e2f] border-[#293247] text-slate-200'
            }`}
          >
            {active && <Check className="w-3.5 h-3.5 text-white shrink-0" />}
            <span>{srv.label}</span>
            {srv.sublabel && (
              <span className={`text-[10px] font-normal ${active ? 'text-blue-200' : 'text-slate-400'}`}>
                {srv.sublabel}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};

interface PlayZMarqueeStripProps {
  text: string;
  to?: string;
}

export const PlayZMarqueeStrip: React.FC<PlayZMarqueeStripProps> = ({ text, to = '/invite' }) => {
  const inner = (
    <div className="w-full overflow-hidden rounded-lg bg-[#10141f] border border-[#222a3d] px-2.5 py-1.5">
      <p className="animate-ssm-marquee text-[11px] sm:text-xs font-medium text-slate-200 tracking-tight">
        {text}
      </p>
    </div>
  );

  if (!to) return <div className="px-3 sm:px-0 pb-2">{inner}</div>;
  return (
    <div className="px-3 sm:px-0 pb-2">
      <Link to={to} className="block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-lg">
        {inner}
      </Link>
    </div>
  );
};

interface PlayZCircleTileProps {
  name: string;
  logoUrl?: string;
  active?: boolean;
  onClick: () => void;
  onMouseEnter?: () => void;
}

export const PlayZCircleTile: React.FC<PlayZCircleTileProps> = ({
  name,
  logoUrl,
  active = false,
  onClick,
  onMouseEnter,
}) => {
  const [failed, setFailed] = useState(false);
  const safeSrc = logoUrl && /^https?:\/\//i.test(logoUrl.trim()) ? logoUrl.trim() : '';

  return (
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      title={name}
      className={`rounded-xl border px-1.5 pt-2.5 pb-2 flex flex-col items-center justify-center gap-1.5 transition-all cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
        active
          ? 'bg-[#141f38] border-blue-500 ring-1 ring-blue-500/40'
          : 'bg-[#10141f] border-[#252d42] hover:bg-[#171d2c] hover:border-[#394566]'
      }`}
    >
      <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-white p-1 flex items-center justify-center overflow-hidden shadow-inner shrink-0">
        {safeSrc && !failed ? (
          <img
            src={safeSrc}
            alt={name}
            loading="lazy"
            onError={() => setFailed(true)}
            className="w-full h-full object-contain"
          />
        ) : (
          <span className="font-display font-extrabold text-xs sm:text-sm text-[#0f172a] tracking-tight">
            {getChannelMonogram(name)}
          </span>
        )}
      </div>
      <span className="text-[11px] font-medium text-slate-100 leading-tight truncate w-full text-center px-0.5">
        {name}
      </span>
    </button>
  );
};
