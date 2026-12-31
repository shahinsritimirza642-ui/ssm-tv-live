import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import QRCode from 'qrcode';
import {
  Cast,
  Check,
  Copy,
  Download,
  ExternalLink,
  ListVideo,
  QrCode,
  Share2,
  ShieldCheck,
  Smartphone,
  Terminal,
  Tv,
  Usb,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCatalog } from '../context/CatalogContext';
import { BrandLogo } from '../components/BrandLogo';
import { PWAInstallButton } from '../components/PWAInstallButton';

const PUBLIC_SHARED_ORIGIN =
  'https://ais-pre-uox7necsxcmwgfudpcmpxn-991926986497.asia-northeast1.run.app';

const GRADLE_SNIPPET = `dependencies {
    implementation("androidx.media3:media3-exoplayer:1.5.1")
    implementation("androidx.media3:media3-exoplayer-hls:1.5.1")
    implementation("androidx.media3:media3-exoplayer-dash:1.5.1")
    implementation("androidx.media3:media3-ui:1.5.1")
    implementation("androidx.media3:media3-datasource-okhttp:1.5.1")
}`;

const EXOPLAYER_SNIPPET = `package com.ssmtv.app.player

import android.net.Uri
import android.os.Bundle
import androidx.appcompat.app.AppCompatActivity
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView

data class StreamServerConfig(
    val name: String,
    val url: String,
    val userAgent: String = "SSM-TV-Android/1.0",
    val referer: String? = null
)

class PlayerActivity : AppCompatActivity() {
    private var player: ExoPlayer? = null
    private lateinit var playerView: PlayerView
    private var serverIndex = 0
    private var servers: List<StreamServerConfig> = emptyList()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        playerView = PlayerView(this)
        setContentView(playerView)
    }

    private fun startServer(index: Int) {
        if (index !in servers.indices) return
        val cfg = servers[index]
        val headers = mutableMapOf<String, String>()
        if (!cfg.referer.isNullOrBlank()) headers["Referer"] = cfg.referer

        val dataSourceFactory = DefaultHttpDataSource.Factory()
            .setUserAgent(cfg.userAgent)
            .setDefaultRequestProperties(headers)

        player?.release()
        player = ExoPlayer.Builder(this)
            .setMediaSourceFactory(DefaultMediaSourceFactory(dataSourceFactory))
            .build()
            .also { exo ->
                playerView.player = exo
                exo.setMediaItem(MediaItem.fromUri(Uri.parse(cfg.url)))
                exo.addListener(object : Player.Listener {
                    override fun onPlayerError(error: PlaybackException) {
                        if (serverIndex + 1 < servers.size) {
                            serverIndex += 1
                            startServer(serverIndex)
                        }
                    }
                })
                exo.prepare()
                exo.playWhenReady = true
            }
    }

    override fun onStop() {
        super.onStop()
        player?.release()
        player = null
    }
}`;

export const AndroidAppPage: React.FC = () => {
  const { isAdmin } = useAuth();
  const { appSettings, channels, serversByChannel } = useCatalog();
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [playlistDownloaded, setPlaylistDownloaded] = useState(false);
  const [qrMode, setQrMode] = useState<'m3u' | 'app'>('m3u');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  const hostedApkUrl = useMemo(() => {
    const raw = (appSettings.apkDownloadUrl || '').trim();
    return /^https?:\/\/.+/i.test(raw) ? raw : '';
  }, [appSettings.apkDownloadUrl]);

  const playablePlaylistEntries = useMemo(() => {
    const items: Array<{ name: string; group: string; logo: string; url: string }> = [];
    for (const ch of channels) {
      if (!ch.isActive) continue;
      const srv = (serversByChannel[ch.id] || []).find(
        (s) => s.isActive && /^https?:\/\/.+/i.test(s.streamUrl.trim()),
      );
      if (!srv) continue;
      items.push({
        name: ch.name.replace(/[\r\n,]+/g, ' ').trim(),
        group: `${ch.countryName} · ${ch.categoryName}`.replace(/[\r\n"]+/g, ' ').trim(),
        logo: (ch.logoUrl || '').replace(/[\r\n"]+/g, '').trim(),
        url: srv.streamUrl.trim(),
      });
    }
    return items;
  }, [channels, serversByChannel]);

  const handleDownloadPlaylist = () => {
    if (!playablePlaylistEntries.length) return;
    const lines = ['#EXTM3U'];
    for (const entry of playablePlaylistEntries) {
      const logoAttr = entry.logo ? ` tvg-logo="${entry.logo}"` : '';
      lines.push(`#EXTINF:-1${logoAttr} group-title="${entry.group}",${entry.name}`);
      lines.push(entry.url);
    }
    const blob = new Blob([lines.join('\n') + '\n'], { type: 'audio/x-mpegurl;charset=utf-8' });
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = 'ssm-tv-live-channels.m3u';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
    setPlaylistDownloaded(true);
    window.setTimeout(() => setPlaylistDownloaded(false), 2500);
  };

  // Always expose the public shareable URL (never accidentally expose the private dev URL)
  const publicDownloadUrl = useMemo(() => {
    if (typeof window === 'undefined') return `${PUBLIC_SHARED_ORIGIN}/download`;
    const origin = window.location.origin;
    if (origin.includes('ais-dev-')) return `${PUBLIC_SHARED_ORIGIN}/download`;
    return `${origin}/download`;
  }, []);

  const publicOrigin = useMemo(() => publicDownloadUrl.replace(/\/download$/, ''), [publicDownloadUrl]);
  const tvPlaylistUrl = `${publicOrigin}/api/tv/playlist.m3u`;
  const tvPlaylistDownloadUrl = `${publicOrigin}/api/tv/playlist.m3u?download=1`;

  useEffect(() => {
    const targetUrl = qrMode === 'm3u' ? tvPlaylistDownloadUrl : publicDownloadUrl;
    let active = true;
    QRCode.toDataURL(targetUrl, {
      width: 220,
      margin: 2,
      color: { dark: '#040711', light: '#ffffff' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [qrMode, tvPlaylistDownloadUrl, publicDownloadUrl]);

  const apkBuildCmds = `# Option A: Trusted Web Activity (Bubblewrap) wrapping this live SSM TV PWA
npm install -g @bubblewrap/cli
bubblewrap init --manifest="${publicDownloadUrl.replace(/\/download$/, '')}/manifest.webmanifest"
bubblewrap build

# Option B: Native Android project with Media3 ExoPlayer
./gradlew assembleRelease`;

  const copyText = (id: string, text: string) => {
    void navigator.clipboard.writeText(text).catch(() => {});
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 2000);
  };

  const handleShare = async () => {
    const shareData = {
      title: `${appSettings.appName} — Live TV & Sports`,
      text: `Download and install ${appSettings.appName} on your phone to watch live TV channels & real-time sports scores:`,
      url: publicDownloadUrl,
    };
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share(shareData);
        return;
      } catch {
        // user cancelled or share unavailable — fall back to copy
      }
    }
    copyText('share-link', publicDownloadUrl);
  };

  const whatsappHref = `https://wa.me/?text=${encodeURIComponent(
    `Download ${appSettings.appName} Live TV & Sports App on your phone:\n${publicDownloadUrl}`,
  )}`;

  const directBrowserUrl = publicDownloadUrl;

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      {/* Hero Download Card */}
      <section className="rounded-3xl bg-[#121620] border border-[#242c40] p-6 sm:p-8 flex flex-col md:flex-row items-center gap-6">
        <div className="shrink-0">
          <BrandLogo
            logoUrl={appSettings.appLogoUrl}
            name={appSettings.appName}
            size="lg"
            showWordmark={false}
          />
        </div>
        <div className="flex-1 text-center md:text-left space-y-2.5">
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">
            Download {appSettings.appName} App
          </h1>
          <p className="text-sm text-slate-300 max-w-xl">
            Install {appSettings.appName} directly on your Android phone, iPhone, or desktop. Watch live TV channels, kids &amp; cartoons, discovery, sports, and live match scores in full-screen 16:9.
          </p>
          <p className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-xl px-3.5 py-2 max-w-xl mx-auto md:mx-0">
            কোনো <strong>.apk</strong> ফাইল ছাড়াই সরাসরি Chrome থেকে <strong>Install App</strong> চাপুন (অথবা <strong>Open in New Tab</strong> খুলে <strong>⋮ মেনু → Install app</strong> চাপুন)—অ্যাপটি ফোনের হোম স্ক্রিনে ইনস্টল হয়ে যাবে।
          </p>
          <div className="flex flex-wrap items-center justify-center md:justify-start gap-2.5 pt-2">
            {hostedApkUrl ? (
              <a
                href={hostedApkUrl}
                download
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#10b981] hover:bg-[#34d399] text-[#090b10] font-bold text-sm transition-colors"
              >
                <Download className="w-4 h-4" />
                Download APK (.apk)
              </a>
            ) : (
              <PWAInstallButton showFallback />
            )}
            {hostedApkUrl && <PWAInstallButton showFallback compact />}
            <a
              href={directBrowserUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-[#1a2235] hover:bg-[#232e47] border border-[#2d3954] text-slate-100 font-semibold text-xs sm:text-sm transition-colors"
            >
              <ExternalLink className="w-4 h-4" />
              Open in New Tab
            </a>
            <button
              onClick={() => void handleShare()}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#06b6d4] hover:bg-[#22d3ee] text-[#040711] font-semibold text-sm transition-colors cursor-pointer"
            >
              {copiedId === 'share-link' ? (
                <>
                  <Check className="w-4 h-4" />
                  Link Copied
                </>
              ) : (
                <>
                  <Share2 className="w-4 h-4" />
                  Share Download Link
                </>
              )}
            </button>
          </div>
          <p className="text-[11px] text-slate-400 pt-1">
            Version {appSettings.appVersion} · Viewer Edition · Free &amp; Lightweight
          </p>
        </div>
      </section>

      {/* Smart TV & Android TV Zero-Typing Setup Hub */}
      <section className="rounded-2xl bg-gradient-to-br from-[#0b1b36] via-[#081022] to-[#060d1c] border border-emerald-500/35 p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <h2 className="font-display text-lg sm:text-xl font-bold text-white flex items-center gap-2">
              <Tv className="w-5 h-5 text-emerald-400 shrink-0" />
              টিভিতে চালানোর সবচেয়ে সহজ পদ্ধতি (লিংক টাইপ ছাড়াই!)
            </h2>
            <p className="text-xs text-slate-300">
              টিভির রিমোট দিয়ে বড় লিংক লেখার ঝামেলা নেই—নিচের যেকোনো একটি সহজ উপায়ে ১ মিনিটে চালু করুন।
            </p>
          </div>
          <span className="text-[11px] font-semibold text-emerald-300 bg-emerald-500/15 border border-emerald-500/35 px-2.5 py-1 rounded-full">
            Zero Typing
          </span>
        </div>

        {/* Step 1: Big Visual 3 Easy Methods (No Typing Required) */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          {/* Method 1: Cast / Smart View */}
          <div className="rounded-xl bg-[#0b1730] border border-cyan-500/35 p-4 space-y-2">
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-lg bg-cyan-500/20 text-cyan-300 flex items-center justify-center shrink-0">
                <Cast className="w-4 h-4" />
              </span>
              <div>
                <p className="text-[10px] font-bold text-cyan-300 uppercase">সবচেয়ে সহজ · ১ নম্বর</p>
                <p className="font-semibold text-white text-sm">ফোন থেকে টিভিতে Cast</p>
              </div>
            </div>
            <ol className="text-slate-200 space-y-1 list-decimal list-inside leading-relaxed">
              <li>কোনো কিছু <strong>ডাউনলোড লাগবে না</strong>! ফোন ও টিভি একই Wi-Fi-তে রাখুন।</li>
              <li>ফোনের ওপর থেকে টেনে <strong>Smart View / Cast / Screen Mirror</strong> চালু করুন।</li>
              <li>টিভির নাম সিলেক্ট করে <strong>SSM TV</strong> ফুলস্ক্রিন করুন—ব্যাস, টিভিতেই চলবে!</li>
            </ol>
          </div>

          {/* Method 2: USB / Send Files to TV */}
          <div className="rounded-xl bg-[#0b1730] border border-emerald-500/40 p-4 space-y-2">
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-lg bg-emerald-500/20 text-emerald-300 flex items-center justify-center shrink-0">
                <Usb className="w-4 h-4" />
              </span>
              <div>
                <p className="text-[10px] font-bold text-emerald-300 uppercase">ডাউনলোড করে · ২ নম্বর</p>
                <p className="font-semibold text-white text-sm">USB বা Send Files to TV</p>
              </div>
            </div>
            <ol className="text-slate-200 space-y-1 list-decimal list-inside leading-relaxed">
              <li>ফোনে নিচের <strong>Download (.m3u)</strong> বাটনে চাপ দিয়ে ফাইলটি নামান।</li>
              <li><strong>USB পেনড্রাইভে</strong> নিন, অথবা Play Store-এর ফ্রি <strong>Send Files to TV</strong> অ্যাপ দিয়ে টিভিতে পাঠান।</li>
              <li>টিভিতে <strong>VLC Player</strong> দিয়ে ফাইলটিতে OK চাপলেই সব চ্যানেল চলে আসবে!</li>
            </ol>
          </div>

          {/* Method 3: Phone Remote Paste */}
          <div className="rounded-xl bg-[#0b1730] border border-[#243d70] p-4 space-y-2">
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-lg bg-sky-500/20 text-sky-300 flex items-center justify-center shrink-0">
                <Smartphone className="w-4 h-4" />
              </span>
              <div>
                <p className="text-[10px] font-bold text-sky-300 uppercase">Android TV · ৩ নম্বর</p>
                <p className="font-semibold text-white text-sm">ফোন দিয়ে পেস্ট করুন</p>
              </div>
            </div>
            <ol className="text-slate-200 space-y-1 list-decimal list-inside leading-relaxed">
              <li>ফোনে <strong>Google TV</strong> অ্যাপ খুলে আপনার টিভির রিমোট কানেক্ট করুন।</li>
              <li>এখানে <strong>Copy TV Playlist Link</strong> বাটনে চাপ দিয়ে লিংক কপি করুন।</li>
              <li>টিভির <strong>TiviMate / VLC</strong> বক্সে ক্লিক করে ফোনের কিবোর্ড থেকে <strong>Paste</strong> করুন!</li>
            </ol>
          </div>
        </div>

        {/* QR Code + Direct Download Action Split */}
        <div className="rounded-xl bg-[#081226] border border-[#1a2f59] p-4 flex flex-col sm:flex-row items-center gap-5">
          {/* Scannable Offline QR Code */}
          <div className="flex flex-col items-center gap-2 shrink-0">
            <div className="w-36 h-36 rounded-xl bg-white p-2 flex items-center justify-center shadow-lg">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt={qrMode === 'm3u' ? 'Scan to download SSM TV playlist file' : 'Scan to open SSM TV download page'}
                  className="w-full h-full object-contain"
                />
              ) : (
                <QrCode className="w-12 h-12 text-slate-400" />
              )}
            </div>
            <div className="flex items-center gap-1 rounded-lg bg-[#040711] p-1 border border-[#1a2b52]">
              <button
                onClick={() => setQrMode('m3u')}
                className={`px-2 py-1 rounded text-[10px] font-semibold cursor-pointer transition-colors ${
                  qrMode === 'm3u' ? 'bg-emerald-500 text-[#040711]' : 'text-slate-300 hover:text-white'
                }`}
              >
                .m3u ফাইল
              </button>
              <button
                onClick={() => setQrMode('app')}
                className={`px-2 py-1 rounded text-[10px] font-semibold cursor-pointer transition-colors ${
                  qrMode === 'app' ? 'bg-cyan-500 text-[#040711]' : 'text-slate-300 hover:text-white'
                }`}
              >
                অ্যাপ লিংক
              </button>
            </div>
            <p className="text-[10px] text-slate-300 text-center max-w-[160px] leading-tight">
              ফোনের ক্যামেরা দিয়ে স্ক্যান করলেই {qrMode === 'm3u' ? 'ফাইল ডাউনলোড হবে' : 'অ্যাপ ওপেন হবে'}
            </p>
          </div>

          {/* Direct One-Tap Buttons + Category Files */}
          <div className="flex-1 w-full space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <a
                href="/api/tv/playlist.m3u?download=1"
                download="ssm-tv-live.m3u"
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#10b981] hover:bg-[#34d399] text-[#040711] font-bold text-sm transition-colors"
              >
                <Download className="w-4 h-4" />
                Download All TV Channels (.m3u)
              </a>

              <button
                onClick={() => copyText('tv-m3u-url', tvPlaylistUrl)}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#0d1d3d] hover:bg-[#142b57] border border-cyan-500/40 text-cyan-200 text-xs sm:text-sm font-semibold cursor-pointer"
              >
                {copiedId === 'tv-m3u-url' ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-400" />
                    TV Link Copied!
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" />
                    Copy TV Playlist Link
                  </>
                )}
              </button>

              {hostedApkUrl && (
                <a
                  href={hostedApkUrl}
                  download
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#06b6d4] hover:bg-[#22d3ee] text-[#040711] text-xs sm:text-sm font-bold"
                >
                  <Download className="w-4 h-4" />
                  Download APK
                </a>
              )}
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-medium text-slate-400">
                নির্দিষ্ট গ্রুপের ফাইল নামান (USB / Send Files to TV-এর জন্য):
              </p>
              <div className="flex flex-wrap gap-2">
                {[
                  { id: 'cricket', label: 'Cricket Servers' },
                  { id: 'football', label: 'Football Servers' },
                  { id: 'other-sports', label: 'Other Sports' },
                  { id: 'bangladesh', label: 'Bangladesh TV' },
                  { id: 'kolkata', label: 'Kolkata & Bengali' },
                  { id: 'movies', label: 'Indian Movies' },
                ].map((grp) => (
                  <a
                    key={grp.id}
                    href={`/api/tv/playlist.m3u?group=${grp.id}&download=1`}
                    download={`ssm-tv-${grp.id}.m3u`}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0b152b] hover:bg-[#132447] border border-[#1d335c] text-slate-200 hover:text-white text-xs font-medium transition-colors"
                  >
                    <Download className="w-3.5 h-3.5 text-cyan-400" />
                    {grp.label} (.m3u)
                  </a>
                ))}
              </div>
            </div>

            <div className="space-y-1 pt-1">
              <label className="text-[11px] font-medium text-slate-400 block">
                IPTV প্লেয়ারের লিংক (ফোনে কপি করে Google TV অ্যাপ দিয়ে পেস্ট করুন):
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  readOnly
                  value={tvPlaylistUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  aria-label="Smart TV IPTV playlist URL"
                  className="flex-1 px-3 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] font-mono text-[11px] text-emerald-200 focus:outline-none"
                />
                {playablePlaylistEntries.length > 0 && (
                  <button
                    onClick={handleDownloadPlaylist}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0d1d3d] hover:bg-[#142b57] border border-[#1f3b6e] text-cyan-200 text-xs font-semibold whitespace-nowrap cursor-pointer"
                  >
                    {playlistDownloaded ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        Saved!
                      </>
                    ) : (
                      <>
                        <ListVideo className="w-3.5 h-3.5" />
                        Custom ({playablePlaylistEntries.length})
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Public Shareable Download Link Box */}
      <section className="rounded-2xl bg-[#081022] border border-[#162344] p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-white flex items-center gap-2">
            <Download className="w-4 h-4 text-cyan-400" />
            Public Download Link
          </h2>
          <span className="text-[11px] font-medium text-emerald-400 inline-flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5" />
            Viewer Only
          </span>
        </div>
        <p className="text-xs text-slate-400">
          Copy and send this link to anyone — they can open it on their phone and install {appSettings.appName} instantly.
        </p>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            readOnly
            value={publicDownloadUrl}
            onFocus={(e) => e.currentTarget.select()}
            aria-label="Public download link"
            className="flex-1 px-3.5 py-2.5 rounded-lg bg-[#040711] border border-[#1a2b52] font-mono text-xs text-cyan-200 focus:outline-none"
          />
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => copyText('copy-url', publicDownloadUrl)}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#0d1d3d] hover:bg-[#142b57] border border-cyan-500/35 text-cyan-200 text-xs font-semibold cursor-pointer"
            >
              {copiedId === 'copy-url' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedId === 'copy-url' ? 'Copied!' : 'Copy'}
            </button>
            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-xs font-semibold"
            >
              WhatsApp
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
      </section>

      {/* Step-by-Step Phone Installation Guide */}
      <section className="rounded-2xl bg-[#081022] border border-[#162344] p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Smartphone className="w-5 h-5 text-cyan-400" />
          <h2 className="font-display text-lg font-semibold text-white">
            How to Install on Your Phone
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="rounded-xl bg-[#0b152b] border border-[#18294d] p-4 space-y-1.5">
            <p className="font-semibold text-white text-sm">Android (Chrome / Edge)</p>
            <ol className="text-slate-300 space-y-1 list-decimal list-inside leading-relaxed">
              <li>Open the download link in <strong>Chrome</strong>.</li>
              <li>Tap <strong>Install App</strong> above, or tap the <strong>⋮ Menu</strong> button.</li>
              <li>Select <strong>Install app / Add to Home screen</strong>.</li>
            </ol>
          </div>

          <div className="rounded-xl bg-[#0b152b] border border-[#18294d] p-4 space-y-1.5">
            <p className="font-semibold text-white text-sm">iPhone / iPad (Safari)</p>
            <ol className="text-slate-300 space-y-1 list-decimal list-inside leading-relaxed">
              <li>Open the download link in <strong>Safari</strong>.</li>
              <li>Tap the <strong>Share</strong> icon at the bottom.</li>
              <li>Tap <strong>Add to Home Screen</strong> → <strong>Add</strong>.</li>
            </ol>
          </div>

          <div className="rounded-xl bg-[#0b152b] border border-[#18294d] p-4 space-y-1.5">
            <p className="font-semibold text-white text-sm">PC / Laptop</p>
            <ol className="text-slate-300 space-y-1 list-decimal list-inside leading-relaxed">
              <li>Open the link in <strong>Chrome</strong> or <strong>Edge</strong>.</li>
              <li>Click the <strong>Install</strong> icon in the address bar.</li>
              <li>Launch {appSettings.appName} directly from your desktop.</li>
            </ol>
          </div>
        </div>

        <div className="flex items-start gap-2.5 pt-2 text-xs text-slate-400">
          <Tv className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
          <span>
            Once installed, {appSettings.appName} launches full-screen like a native app with fast channel switching, 16:9 video playback, live scores, and automatic updates whenever new channels are added.
          </span>
        </div>
      </section>

      {/* Developer / Native APK Build Section — strictly hidden from public viewers, visible only to the owner/admin */}
      {isAdmin && (
        <div className="space-y-6 pt-4 border-t border-[#162344]">
          <div className="rounded-xl bg-[#0b1730] border border-cyan-500/30 p-4 text-xs text-cyan-100">
            <strong>Owner-Only Section:</strong> Public viewers downloading from this link do <strong>not</strong> see this section or any Admin Panel controls. Only your verified administrator account can access <code className="font-mono">/admin</code>.
          </div>

          <section className="rounded-2xl bg-[#081022] border border-amber-500/30 p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-white">
                Generate a Real Signed Android .APK (Free, 2 Minutes)
              </h2>
              <span className="text-[11px] text-amber-300 font-medium">Owner Only</span>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              This cloud server does not have Java or Android Studio installed, so it cannot compile a binary <code className="font-mono">.apk</code> file directly (and we never create fake APK files). To get a <strong>real signed .apk</strong> that wraps your live {appSettings.appName} app without coding:
            </p>
            <ol className="text-xs text-slate-300 space-y-1.5 list-decimal list-inside leading-relaxed">
              <li>Click <strong>Copy App URL</strong> below: <code className="font-mono text-cyan-200">{publicDownloadUrl.replace(/\/download$/, '')}</code></li>
              <li>Open <strong>PWABuilder</strong> (official free Microsoft tool) and paste the URL.</li>
              <li>Click <strong>Package for stores → Android → Download Package</strong> to get your signed <code className="font-mono">.apk</code> file.</li>
            </ol>
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                onClick={() => copyText('app-origin', publicDownloadUrl.replace(/\/download$/, ''))}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0d1d3d] hover:bg-[#142b57] border border-cyan-500/35 text-cyan-200 text-xs font-semibold cursor-pointer"
              >
                {copiedId === 'app-origin' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedId === 'app-origin' ? 'App URL Copied!' : 'Copy App URL'}
              </button>
              <a
                href="https://www.pwabuilder.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#040711] text-xs font-semibold"
              >
                Open PWABuilder
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <Link
                to="/admin/settings"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-xs font-semibold"
              >
                Add Hosted APK Link in Settings
              </Link>
            </div>
          </section>

          <section className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-display text-base font-semibold text-white flex items-center gap-2">
                <Terminal className="w-4 h-4 text-cyan-400" />
                Signed APK Build Commands (Optional)
              </h2>
              <button
                onClick={() => copyText('cmds', apkBuildCmds)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0d1730] border border-[#1a2b52] text-xs text-slate-200 hover:border-cyan-500/40 cursor-pointer"
              >
                {copiedId === 'cmds' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedId === 'cmds' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="p-4 rounded-xl bg-[#040711] border border-[#162344] text-xs font-mono text-cyan-200 overflow-x-auto">
              {apkBuildCmds}
            </pre>
          </section>

          <section className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-display text-base font-semibold text-white">
                Native Android Media3 ExoPlayer Dependencies
              </h2>
              <button
                onClick={() => copyText('gradle', GRADLE_SNIPPET)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0d1730] border border-[#1a2b52] text-xs text-slate-200 hover:border-cyan-500/40 cursor-pointer"
              >
                {copiedId === 'gradle' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedId === 'gradle' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="p-4 rounded-xl bg-[#040711] border border-[#162344] text-xs font-mono text-cyan-200 overflow-x-auto">
              {GRADLE_SNIPPET}
            </pre>
          </section>

          <section className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-display text-base font-semibold text-white">
                PlayerActivity.kt (HLS / DASH / MP4 with Failover)
              </h2>
              <button
                onClick={() => copyText('kotlin', EXOPLAYER_SNIPPET)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0d1730] border border-[#1a2b52] text-xs text-slate-200 hover:border-cyan-500/40 cursor-pointer"
              >
                {copiedId === 'kotlin' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedId === 'kotlin' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="p-4 rounded-xl bg-[#040711] border border-[#162344] text-xs font-mono text-slate-200 overflow-x-auto max-h-[380px]">
              {EXOPLAYER_SNIPPET}
            </pre>
          </section>
        </div>
      )}
    </div>
  );
};
