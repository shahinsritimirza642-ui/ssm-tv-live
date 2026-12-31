import React, { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Save } from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { useCatalog } from '../../context/CatalogContext';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { isValidHttpUrl } from '../../lib/validators';
import type { ThemeAccent } from '../../types/tv';

export const AdminSettings: React.FC = () => {
  const { appSettings, countries, categories } = useCatalog();

  const [appName, setAppName] = useState(appSettings.appName);
  const [appLogoUrl, setAppLogoUrl] = useState(appSettings.appLogoUrl || '');
  const [splashEnabled, setSplashEnabled] = useState(appSettings.splashEnabled);
  const [themeAccent, setThemeAccent] = useState<ThemeAccent>(appSettings.themeAccent);
  const [defaultCountryId, setDefaultCountryId] = useState(appSettings.defaultCountryId);
  const [defaultCategoryId, setDefaultCategoryId] = useState(appSettings.defaultCategoryId);
  const [autoplayEnabled, setAutoplayEnabled] = useState(appSettings.autoplayEnabled);
  const [autoFailoverEnabled, setAutoFailoverEnabled] = useState(appSettings.autoFailoverEnabled);
  const [mutedStart, setMutedStart] = useState(appSettings.mutedStart);
  const [contactEmail, setContactEmail] = useState(appSettings.contactEmail || '');
  const [contactUrl, setContactUrl] = useState(appSettings.contactUrl || '');
  const [apkDownloadUrl, setApkDownloadUrl] = useState(appSettings.apkDownloadUrl || '');
  const [privacyPolicy, setPrivacyPolicy] = useState(appSettings.privacyPolicy || '');
  const [termsAndConditions, setTermsAndConditions] = useState(appSettings.termsAndConditions || '');
  const [appVersion, setAppVersion] = useState(appSettings.appVersion);

  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setAppName(appSettings.appName);
    setAppLogoUrl(appSettings.appLogoUrl || '');
    setSplashEnabled(appSettings.splashEnabled);
    setThemeAccent(appSettings.themeAccent);
    setDefaultCountryId(appSettings.defaultCountryId);
    setDefaultCategoryId(appSettings.defaultCategoryId);
    setAutoplayEnabled(appSettings.autoplayEnabled);
    setAutoFailoverEnabled(appSettings.autoFailoverEnabled);
    setMutedStart(appSettings.mutedStart);
    setContactEmail(appSettings.contactEmail || '');
    setContactUrl(appSettings.contactUrl || '');
    setApkDownloadUrl(appSettings.apkDownloadUrl || '');
    setPrivacyPolicy(appSettings.privacyPolicy || '');
    setTermsAndConditions(appSettings.termsAndConditions || '');
    setAppVersion(appSettings.appVersion);
  }, [appSettings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedMsg(null);
    if (appLogoUrl.trim() && !isValidHttpUrl(appLogoUrl) && !appLogoUrl.startsWith('/')) {
      setError('App Logo URL must be a valid http:// or https:// URL.');
      return;
    }
    if (contactUrl.trim() && !isValidHttpUrl(contactUrl)) {
      setError('Contact URL must start with http:// or https://.');
      return;
    }
    if (apkDownloadUrl.trim() && !isValidHttpUrl(apkDownloadUrl)) {
      setError('Hosted APK Download URL must start with http:// or https://.');
      return;
    }
    setSaving(true);
    try {
      const normalizedLogo = appLogoUrl.startsWith('/') ? '' : appLogoUrl.trim().slice(0, 512);
      await setDoc(doc(db, 'app_settings', 'global'), {
        appName: (appName.trim() || 'SSM TV').slice(0, 80),
        appLogoUrl: normalizedLogo,
        splashEnabled,
        themeAccent,
        defaultCountryId,
        defaultCategoryId,
        autoplayEnabled,
        autoFailoverEnabled,
        mutedStart,
        contactEmail: contactEmail.trim().slice(0, 254),
        contactUrl: contactUrl.trim().slice(0, 512),
        apkDownloadUrl: apkDownloadUrl.trim().slice(0, 1024),
        privacyPolicy: privacyPolicy.slice(0, 6000),
        termsAndConditions: termsAndConditions.slice(0, 6000),
        appVersion: (appVersion.trim() || '1.0.0').slice(0, 32),
        directorySeeded: Boolean(appSettings.directorySeeded),
        updatedAt: serverTimestamp(),
      });
      setSavedMsg('App settings saved to Cloud Firestore. Public app updates automatically.');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, 'app_settings/global');
      } catch (wrapped) {
        setError(wrapped instanceof Error ? wrapped.message : 'Failed to save settings.');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-white">App Settings</h1>
        <p className="text-sm text-slate-400 mt-1">
          Configure SSM TV branding, player defaults, contact info, privacy policy, and terms.
        </p>
      </div>

      <form onSubmit={(e) => void handleSave(e)} className="bg-[#081022] border border-[#162344] rounded-2xl p-6 space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">App Name</label>
            <input required maxLength={80} value={appName} onChange={(e) => setAppName(e.target.value)} className="w-full px-3.5 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">App Version</label>
            <input required maxLength={32} value={appVersion} onChange={(e) => setAppVersion(e.target.value)} className="w-full px-3.5 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white font-mono" />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-300 mb-1">Custom App Logo URL (optional https://)</label>
            <input maxLength={512} value={appLogoUrl} onChange={(e) => setAppLogoUrl(e.target.value)} placeholder="Leave blank to use default SSM TV emblem" className="w-full px-3.5 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Default Country</label>
            <select value={defaultCountryId} onChange={(e) => setDefaultCountryId(e.target.value)} className="w-full px-3.5 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white">
              <option value="all">All Countries</option>
              {countries.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Default Category</label>
            <select value={defaultCategoryId} onChange={(e) => setDefaultCategoryId(e.target.value)} className="w-full px-3.5 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white">
              <option value="all">All Channels</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>{cat.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Theme Accent</label>
            <select value={themeAccent} onChange={(e) => setThemeAccent(e.target.value as ThemeAccent)} className="w-full px-3.5 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white">
              <option value="cyan">Electric Cyan</option>
              <option value="blue">Sapphire Blue</option>
              <option value="sky">Broadcast Sky</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Contact Email</label>
            <input type="email" maxLength={254} value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} className="w-full px-3.5 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white" />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-300 mb-1">Contact Website URL</label>
            <input maxLength={512} value={contactUrl} onChange={(e) => setContactUrl(e.target.value)} placeholder="https://..." className="w-full px-3.5 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white" />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-cyan-300 mb-1">
              Hosted Android APK Download URL (optional https:// direct link)
            </label>
            <input
              maxLength={1024}
              value={apkDownloadUrl}
              onChange={(e) => setApkDownloadUrl(e.target.value)}
              placeholder="https://github.com/your-repo/releases/latest/download/SSM-TV.apk"
              className="w-full px-3.5 py-2 rounded-lg bg-[#040711] border border-cyan-500/35 text-sm text-white font-mono"
            />
            <p className="text-[11px] text-slate-400 mt-1">
              Paste a real hosted <code className="font-mono">.apk</code> link (from GitHub Releases, Firebase Storage, etc.). Once saved, the automatic <strong>Download APK</strong> button activates on <code className="font-mono">/download</code> for all users.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4 border-t border-[#14203d] text-sm text-slate-300">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={splashEnabled} onChange={(e) => setSplashEnabled(e.target.checked)} className="accent-cyan-500" />
            Show SSM TV splash screen on launch
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={autoFailoverEnabled} onChange={(e) => setAutoFailoverEnabled(e.target.checked)} className="accent-cyan-500" />
            Automatic failover between active servers
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={autoplayEnabled} onChange={(e) => setAutoplayEnabled(e.target.checked)} className="accent-cyan-500" />
            Autoplay stream when opening channel
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={mutedStart} onChange={(e) => setMutedStart(e.target.checked)} className="accent-cyan-500" />
            Start muted for browser autoplay compatibility
          </label>
        </div>

        <div className="space-y-4 pt-4 border-t border-[#14203d]">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Privacy Policy</label>
            <textarea rows={5} maxLength={6000} value={privacyPolicy} onChange={(e) => setPrivacyPolicy(e.target.value)} className="w-full px-3.5 py-2.5 rounded-lg bg-[#040711] border border-[#1a2b52] text-xs text-slate-200 leading-relaxed" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Terms &amp; Conditions</label>
            <textarea rows={5} maxLength={6000} value={termsAndConditions} onChange={(e) => setTermsAndConditions(e.target.value)} className="w-full px-3.5 py-2.5 rounded-lg bg-[#040711] border border-[#1a2b52] text-xs text-slate-200 leading-relaxed" />
          </div>
        </div>

        {savedMsg && (
          <div className="flex items-center gap-2 text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-lg p-3">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {savedMsg}
          </div>
        )}
        {error && (
          <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg p-3">
            {error}
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-[#040711] font-semibold text-sm cursor-pointer"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </form>
    </div>
  );
};
