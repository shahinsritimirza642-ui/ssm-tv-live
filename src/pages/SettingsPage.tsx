import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  Download,
  Gauge,
  Globe,
  Heart,
  History,
  LayoutGrid,
  Loader2,
  MessageCircle,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trophy,
  Tv,
  Wifi,
} from 'lucide-react';
import { useCatalog } from '../context/CatalogContext';
import {
  useViewerSettings,
  type PreferredQuality,
  type StartupRegion,
} from '../context/ViewerSettingsContext';

const QUALITY_OPTIONS: Array<{ id: PreferredQuality; label: string; desc: string }> = [
  { id: 'auto', label: 'Auto (Fast)', desc: 'নেট অনুযায়ী দ্রুত চালু হবে' },
  { id: '360', label: '360p', desc: 'ডেটা সেভার / ধীর নেট' },
  { id: '480', label: '480p', desc: 'স্মুথ ও পরিষ্কার' },
  { id: '720', label: '720p HD', desc: 'ভালো নেটের জন্য HD' },
  { id: '1080', label: '1080p FHD', desc: 'ফাইবার / Wi-Fi ফুল HD' },
];

const REGION_OPTIONS: Array<{ id: StartupRegion; label: string; flag: string }> = [
  { id: 'all', label: 'All Regions', flag: '🌐' },
  { id: 'bangladesh', label: 'Bangladesh', flag: '🇧🇩' },
  { id: 'india', label: 'India & Kolkata', flag: '🇮🇳' },
  { id: 'pakistan', label: 'Pakistan', flag: '🇵🇰' },
  { id: 'international', label: 'International', flag: '🌍' },
];

export const SettingsPage: React.FC = () => {
  const { appSettings } = useCatalog();
  const { settings, updateSettings, resetSettings } = useViewerSettings();
  const [updatingApp, setUpdatingApp] = useState(false);
  const [updateMsg, setUpdateMsg] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  const flashSaved = () => {
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 1800);
  };

  const applySetting = (patch: Parameters<typeof updateSettings>[0]) => {
    updateSettings(patch);
    flashSaved();
  };

  const handleCheckUpdate = async () => {
    setUpdatingApp(true);
    setUpdateMsg(null);
    try {
      // Clear stale API caches without wiping user's saved preferences or favorites
      try {
        window.localStorage.removeItem('ssm_tv_resolved_cache_v1');
      } catch {
        // ignore
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.update()));
        const waiting = regs.find((r) => r.waiting);
        if (waiting) {
          waiting.waiting?.postMessage({ type: 'SKIP_WAITING' });
          setUpdateMsg('নতুন আপডেট ইনস্টল হচ্ছে... পেজটি রিলোড হচ্ছে।');
          window.setTimeout(() => window.location.reload(), 900);
          return;
        }
      }
      setUpdateMsg(`আপনার অ্যাপটি এখন সর্বশেষ সংস্করণে (${appSettings.appVersion || '2.0.0'}) আপডেট করা আছে!`);
    } catch {
      setUpdateMsg('আপডেট চেক করা যায়নি। ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করুন।');
    } finally {
      setUpdatingApp(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      {/* Header */}
      <section className="rounded-3xl bg-gradient-to-br from-[#0b1b3d] via-[#081228] to-[#060b18] border border-cyan-500/30 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-cyan-300 uppercase tracking-wider">
            <SlidersHorizontal className="w-4 h-4" />
            TV Panel &amp; Viewer Settings
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">
            আপনার টিভি দেখার সেটিংস
          </h1>
          <p className="text-xs sm:text-sm text-slate-300">
            ফোন ও স্মার্ট টিভি—দুটোতেই পছন্দমতো ভিডিও কোয়ালিটি, বড় লেখা ও অটো-ফিক্স সেট করুন।
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {savedNotice && (
            <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-200 text-xs font-semibold">
              <CheckCircle2 className="w-3.5 h-3.5" />
              সেভ হয়েছে
            </span>
          )}
          <button
            onClick={() => {
              resetSettings();
              flashSaved();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0d1d3d] hover:bg-[#142b57] border border-[#213b70] text-slate-200 text-xs font-semibold cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>
        </div>
      </section>

      {/* 1. Video Quality & Fast Playback */}
      <section className="rounded-2xl bg-[#081022] border border-[#18294d] p-5 space-y-4">
        <div className="flex items-center gap-2.5">
          <span className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 flex items-center justify-center shrink-0">
            <Gauge className="w-4.5 h-4.5" />
          </span>
          <div>
            <h2 className="font-display text-base sm:text-lg font-semibold text-white">
              ভিডিও কোয়ালিটি ও স্পিড
            </h2>
            <p className="text-xs text-slate-400">
              সব চ্যানেল চালু হওয়ার সময় কোন কোয়ালিটি বেছে নেবে তা ঠিক করুন।
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2.5">
          {QUALITY_OPTIONS.map((opt) => {
            const active = settings.preferredQuality === opt.id;
            return (
              <button
                key={opt.id}
                onClick={() => applySetting({ preferredQuality: opt.id })}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  active
                    ? 'bg-cyan-500/20 border-cyan-400 ring-1 ring-cyan-400/40'
                    : 'bg-[#0b152b] border-[#1a2e58] hover:border-cyan-500/40'
                }`}
              >
                <p className={`text-sm font-bold font-mono ${active ? 'text-cyan-200' : 'text-white'}`}>
                  {opt.label}
                </p>
                <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">{opt.desc}</p>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <button
            onClick={() => applySetting({ dataSaver: !settings.dataSaver })}
            className={`p-3.5 rounded-xl border flex items-center justify-between gap-3 text-left cursor-pointer transition-colors ${
              settings.dataSaver
                ? 'bg-emerald-500/15 border-emerald-400/60'
                : 'bg-[#0b152b] border-[#1a2e58] hover:border-cyan-500/35'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Wifi className={`w-4 h-4 shrink-0 ${settings.dataSaver ? 'text-emerald-300' : 'text-slate-400'}`} />
              <div>
                <p className="text-xs sm:text-sm font-semibold text-white">ডেটা সেভার মোড</p>
                <p className="text-[11px] text-slate-400">কম MB-তে দ্রুত ভিডিও লোড হবে (360p)</p>
              </div>
            </div>
            <span
              className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                settings.dataSaver ? 'bg-emerald-500 justify-end' : 'bg-slate-700 justify-start'
              }`}
            >
              <span className="w-5 h-5 rounded-full bg-white shadow" />
            </span>
          </button>

          <button
            onClick={() => applySetting({ autoAiFix: !settings.autoAiFix })}
            className={`p-3.5 rounded-xl border flex items-center justify-between gap-3 text-left cursor-pointer transition-colors ${
              settings.autoAiFix
                ? 'bg-cyan-500/15 border-cyan-400/60'
                : 'bg-[#0b152b] border-[#1a2e58] hover:border-cyan-500/35'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Sparkles className={`w-4 h-4 shrink-0 ${settings.autoAiFix ? 'text-cyan-300' : 'text-slate-400'}`} />
              <div>
                <p className="text-xs sm:text-sm font-semibold text-white">AI অটো-ফিক্স অ্যাসিস্ট্যান্ট</p>
                <p className="text-[11px] text-slate-400">চ্যানেল আটকে গেলে নিজেই ঠিক করবে</p>
              </div>
            </div>
            <span
              className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                settings.autoAiFix ? 'bg-cyan-500 justify-end' : 'bg-slate-700 justify-start'
              }`}
            >
              <span className="w-5 h-5 rounded-full bg-white shadow" />
            </span>
          </button>
        </div>
      </section>

      {/* 2. Smart TV & Screen Layout */}
      <section className="rounded-2xl bg-[#081022] border border-[#18294d] p-5 space-y-4">
        <div className="flex items-center gap-2.5">
          <span className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 flex items-center justify-center shrink-0">
            <Tv className="w-4.5 h-4.5" />
          </span>
          <div>
            <h2 className="font-display text-base sm:text-lg font-semibold text-white">
              টিভি ডিসপ্লে ও রিমোট মোড
            </h2>
            <p className="text-xs text-slate-400">
              দূর থেকে টিভিতে দেখতে বড় লেখা ও বড় চ্যানেল কার্ড চালু করুন।
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            onClick={() => applySetting({ tvMode: !settings.tvMode })}
            className={`p-3.5 rounded-xl border flex items-center justify-between gap-3 text-left cursor-pointer transition-colors ${
              settings.tvMode
                ? 'bg-emerald-500/15 border-emerald-400/60'
                : 'bg-[#0b152b] border-[#1a2e58] hover:border-cyan-500/35'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Tv className={`w-4 h-4 shrink-0 ${settings.tvMode ? 'text-emerald-300' : 'text-slate-400'}`} />
              <div>
                <p className="text-xs sm:text-sm font-semibold text-white">Smart TV Big-Text মোড</p>
                <p className="text-[11px] text-slate-400">বড় ফন্ট ও রিমোট ফোকাস হাইলাইট</p>
              </div>
            </div>
            <span
              className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                settings.tvMode ? 'bg-emerald-500 justify-end' : 'bg-slate-700 justify-start'
              }`}
            >
              <span className="w-5 h-5 rounded-full bg-white shadow" />
            </span>
          </button>

          <button
            onClick={() =>
              applySetting({ cardDensity: settings.cardDensity === 'large' ? 'standard' : 'large' })
            }
            className={`p-3.5 rounded-xl border flex items-center justify-between gap-3 text-left cursor-pointer transition-colors ${
              settings.cardDensity === 'large'
                ? 'bg-cyan-500/15 border-cyan-400/60'
                : 'bg-[#0b152b] border-[#1a2e58] hover:border-cyan-500/35'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <LayoutGrid
                className={`w-4 h-4 shrink-0 ${
                  settings.cardDensity === 'large' ? 'text-cyan-300' : 'text-slate-400'
                }`}
              />
              <div>
                <p className="text-xs sm:text-sm font-semibold text-white">বড় চ্যানেল কার্ড (TV Tiles)</p>
                <p className="text-[11px] text-slate-400">
                  {settings.cardDensity === 'large' ? 'এখন বড় কার্ড চালু আছে' : 'এখন স্ট্যান্ডার্ড সাইজ'}
                </p>
              </div>
            </div>
            <span
              className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                settings.cardDensity === 'large' ? 'bg-cyan-500 justify-end' : 'bg-slate-700 justify-start'
              }`}
            >
              <span className="w-5 h-5 rounded-full bg-white shadow" />
            </span>
          </button>
        </div>

        {/* Preferred Startup Region */}
        <div className="space-y-2 pt-1">
          <p className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
            <Globe className="w-3.5 h-3.5 text-cyan-400" />
            অ্যাপ খুললেই কোন দেশের চ্যানেল আগে দেখাবে:
          </p>
          <div className="flex flex-wrap gap-2">
            {REGION_OPTIONS.map((reg) => {
              const active = settings.defaultRegion === reg.id;
              return (
                <button
                  key={reg.id}
                  onClick={() => applySetting({ defaultRegion: reg.id })}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border cursor-pointer transition-colors ${
                    active
                      ? 'bg-cyan-500 text-[#040711] border-cyan-400'
                      : 'bg-[#0b152b] border-[#1a2e58] text-slate-200 hover:border-cyan-500/40'
                  }`}
                >
                  <span aria-hidden="true">{reg.flag}</span>
                  <span>{reg.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* 3. App Update Section for Public Installed Users */}
      <section className="rounded-2xl bg-gradient-to-br from-[#0b1d36] via-[#081226] to-[#060d1c] border border-cyan-500/30 p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="font-display text-base sm:text-lg font-semibold text-white flex items-center gap-2">
              <RefreshCw className="w-4.5 h-4.5 text-cyan-300" />
              অ্যাপ আপডেট ও ভার্সন ({appSettings.appVersion || '2.0.0'})
            </h2>
            <p className="text-xs text-slate-300">
              যারা আগেই অ্যাপটি ডাউনলোড করেছেন, তাদের সবার জন্য নতুন ডিজাইন অটোমেটিক আপডেট হবে। চাইলে এখান থেকেও চেক করুন।
            </p>
          </div>

          <button
            onClick={() => void handleCheckUpdate()}
            disabled={updatingApp}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#06b6d4] hover:bg-[#22d3ee] disabled:opacity-60 text-[#040711] text-xs sm:text-sm font-bold cursor-pointer shrink-0"
          >
            {updatingApp ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            Check for Update
          </button>
        </div>

        {updateMsg && (
          <p className="text-xs text-emerald-200 bg-emerald-500/10 border border-emerald-500/30 rounded-xl px-3.5 py-2.5">
            {updateMsg}
          </p>
        )}
      </section>

      {/* 4. Quick TV & Support Shortcuts */}
      <section className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <Link
          to="/sports"
          className="rounded-2xl bg-[#081022] hover:bg-[#0e1c3a] border border-[#18294d] hover:border-cyan-500/40 p-4 flex flex-col gap-1.5 transition-colors"
        >
          <Trophy className="w-5 h-5 text-amber-400" />
          <span className="font-semibold text-white">Live Sports</span>
          <span className="text-[11px] text-slate-400">ম্যাচ ও স্কোর</span>
        </Link>
        <Link
          to="/favorites"
          className="rounded-2xl bg-[#081022] hover:bg-[#0e1c3a] border border-[#18294d] hover:border-cyan-500/40 p-4 flex flex-col gap-1.5 transition-colors"
        >
          <Heart className="w-5 h-5 text-rose-400" />
          <span className="font-semibold text-white">Favorites</span>
          <span className="text-[11px] text-slate-400">প্রিয় চ্যানেল</span>
        </Link>
        <Link
          to="/history"
          className="rounded-2xl bg-[#081022] hover:bg-[#0e1c3a] border border-[#18294d] hover:border-cyan-500/40 p-4 flex flex-col gap-1.5 transition-colors"
        >
          <History className="w-5 h-5 text-cyan-400" />
          <span className="font-semibold text-white">History</span>
          <span className="text-[11px] text-slate-400">আগে দেখা টিভি</span>
        </Link>
        <Link
          to="/download"
          className="rounded-2xl bg-[#081022] hover:bg-[#0e1c3a] border border-[#18294d] hover:border-emerald-500/40 p-4 flex flex-col gap-1.5 transition-colors"
        >
          <Download className="w-5 h-5 text-emerald-400" />
          <span className="font-semibold text-white">TV Setup</span>
          <span className="text-[11px] text-slate-400">QR ও Cast গাইড</span>
        </Link>
      </section>

      <div className="flex justify-center pt-1">
        <button
          onClick={() => window.dispatchEvent(new CustomEvent('ssm-open-ai-chat', { detail: {} }))}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#0d1d3d] hover:bg-[#142b57] border border-cyan-500/35 text-cyan-200 text-xs sm:text-sm font-semibold cursor-pointer"
        >
          <MessageCircle className="w-4 h-4" />
          সমস্যা হলে AI সাপোর্টে মেসেজ করুন
        </button>
      </div>
    </div>
  );
};
