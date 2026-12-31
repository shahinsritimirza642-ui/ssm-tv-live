import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, ExternalLink, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

const PUBLIC_DOWNLOAD_URL =
  'https://ais-pre-uox7necsxcmwgfudpcmpxn-991926986497.asia-northeast1.run.app/download';

interface PWAInstallButtonProps {
  compact?: boolean;
  showFallback?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  compact = false,
  showFallback = false,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copied, setCopied] = useState(false);

  const shareUrl = useMemo(() => {
    if (typeof window === 'undefined') return PUBLIC_DOWNLOAD_URL;
    if (window.location.origin.includes('ais-dev-')) return PUBLIC_DOWNLOAD_URL;
    return `${window.location.origin}/download`;
  }, []);

  const handleCopy = () => {
    void navigator.clipboard.writeText(shareUrl).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  if (isInstalled && !showFallback) return null;

  if (isInstallable) {
    return (
      <button
        onClick={() => void install()}
        className={`inline-flex items-center justify-center gap-2 rounded-lg bg-[#10b981] hover:bg-[#34d399] text-[#040711] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          compact ? 'px-3 py-1.5 text-xs' : 'px-4 py-2 text-sm'
        }`}
      >
        <Download className="w-4 h-4" />
        Install App
      </button>
    );
  }

  if (isIOS || showFallback) {
    const inIframe = (() => {
      try {
        return typeof window !== 'undefined' && window.self !== window.top;
      } catch {
        return true;
      }
    })();

    return (
      <>
        <button
          onClick={() => setShowGuide(true)}
          className={`inline-flex items-center justify-center gap-2 rounded-lg bg-[#10b981] hover:bg-[#34d399] text-[#090b10] font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            compact ? 'px-3 py-1.5 text-xs' : 'px-5 py-2.5 text-sm'
          }`}
        >
          {isIOS ? <Share className="w-4 h-4" /> : <Download className="w-4 h-4" />}
          {isInstalled ? 'Already Installed' : 'Install App'}
        </button>

        {showGuide && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="w-full max-w-sm bg-[#121620] border border-[#252d42] rounded-2xl p-6 text-left space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display font-bold text-white">ফোনে SSM TV ইনস্টল করুন</h3>
                <button
                  onClick={() => setShowGuide(false)}
                  aria-label="Close"
                  className="p-1.5 text-slate-400 hover:text-white rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {isIOS ? (
                <ol className="space-y-2 text-xs text-slate-300 list-decimal list-inside leading-relaxed">
                  <li><strong>Safari</strong> ব্রাউজারে এই লিংকটি ওপেন করুন।</li>
                  <li>নিচের <strong>Share</strong> আইকনে চাপ দিন।</li>
                  <li><strong>Add to Home Screen → Add</strong> চাপুন।</li>
                </ol>
              ) : (
                <div className="space-y-3 text-xs text-slate-300 leading-relaxed">
                  <p className="text-amber-200 bg-amber-500/10 border border-amber-500/25 rounded-lg p-2.5">
                    {inIframe
                      ? 'প্রিভিউ ফ্রেমের ভেতর থেকে ব্রাউজার অ্যাপ ইনস্টল করতে দেয় না। নিচের বাটন দিয়ে সরাসরি Chrome-এ খুলুন:'
                      : 'সরাসরি অ্যাপ ইনস্টল করতে নিচের ধাপগুলো অনুসরণ করুন:'}
                  </p>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      readOnly
                      value={shareUrl}
                      onFocus={(e) => e.currentTarget.select()}
                      className="flex-1 min-w-0 px-2.5 py-2 rounded-lg bg-[#090b10] border border-[#252d42] font-mono text-[10px] text-slate-200 focus:outline-none"
                    />
                    <button
                      onClick={handleCopy}
                      className="px-3 py-2 rounded-lg bg-[#1a2235] border border-[#2f3b58] text-white font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      {copied ? <Check className="w-3.5 h-3.5 text-[#34d399]" /> : <Copy className="w-3.5 h-3.5" />}
                      {copied ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <ol className="space-y-1.5 list-decimal list-inside">
                    <li><strong>Open in Chrome Tab</strong> চাপুন (অথবা লিংক Copy করে Chrome-এ পেস্ট করুন)।</li>
                    <li>Chrome-এর উপরের ডানদিকে <strong>⋮ মেনু</strong> চাপুন।</li>
                    <li><strong>Install app</strong> অথবা <strong>Add to Home screen</strong> চাপুন — আইকন সরাসরি ফোনে চলে আসবে!</li>
                  </ol>
                  <a
                    href={shareUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-lg bg-[#10b981] hover:bg-[#34d399] text-[#090b10] font-bold text-xs transition-colors"
                  >
                    Open in Chrome Tab
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              )}
              <button
                onClick={() => setShowGuide(false)}
                className="w-full py-2 rounded-lg bg-[#1a2235] border border-[#2b3650] text-slate-200 hover:text-white font-medium text-xs transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
