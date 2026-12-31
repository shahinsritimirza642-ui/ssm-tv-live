import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  Archive,
  CheckCircle2,
  Clock,
  Download,
  Loader2,
  ShieldAlert,
  Upload,
  XCircle,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import { isValidHttpUrl } from '../../lib/validators';

interface BackupPayload {
  app: string;
  version: number;
  exportedAt: string;
  collections: {
    countries?: Array<Record<string, unknown>>;
    categories?: Array<Record<string, unknown>>;
    channels?: Array<Record<string, unknown>>;
    stream_servers?: Array<Record<string, unknown>>;
  };
  app_settings?: Record<string, unknown> | null;
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]+$/;
const AUTO_BACKUP_STORAGE_KEY = 'ssm_tv_auto_backup_v1';
const AUTO_BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;

interface AutoBackupConfig {
  enabled: boolean;
  lastBackupAt: string | null;
}

function readAutoBackupConfig(): AutoBackupConfig {
  try {
    const raw = localStorage.getItem(AUTO_BACKUP_STORAGE_KEY);
    if (!raw) return { enabled: false, lastBackupAt: null };
    const parsed = JSON.parse(raw) as Partial<AutoBackupConfig>;
    return {
      enabled: Boolean(parsed.enabled),
      lastBackupAt: typeof parsed.lastBackupAt === 'string' ? parsed.lastBackupAt : null,
    };
  } catch {
    return { enabled: false, lastBackupAt: null };
  }
}

function writeAutoBackupConfig(cfg: AutoBackupConfig) {
  try {
    localStorage.setItem(AUTO_BACKUP_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage quota errors
  }
}

function sanitizeSafeUrl(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed || !isValidHttpUrl(trimmed)) return '';
  return trimmed.slice(0, maxLen);
}

export const AdminBackup: React.FC = () => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [exporting, setExporting] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [parsedBackup, setParsedBackup] = useState<BackupPayload | null>(null);
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [autoBackup, setAutoBackup] = useState<AutoBackupConfig>(() => readAutoBackupConfig());
  const [statusMessage, setStatusMessage] = useState<{ type: 'ok' | 'error'; text: string } | null>(
    null,
  );

  const handleExport = useCallback(async (isAutomatic = false) => {
    setExporting(true);
    setStatusMessage(null);
    try {
      const [countriesSnap, categoriesSnap, channelsSnap, serversSnap, settingsSnap] =
        await Promise.all([
          getDocs(query(collection(db, 'countries'), limit(200))),
          getDocs(query(collection(db, 'categories'), limit(200))),
          getDocs(query(collection(db, 'channels'), limit(1500))),
          getDocs(query(collection(db, 'stream_servers'), limit(5000))),
          getDoc(doc(db, 'app_settings', 'global')),
        ]);

      const stripTimestamps = (data: Record<string, unknown>) => {
        const copy: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(data)) {
          if (k === 'createdAt' || k === 'updatedAt') continue;
          copy[k] = v;
        }
        return copy;
      };

      const payload: BackupPayload = {
        app: 'SSM TV',
        version: 1,
        exportedAt: new Date().toISOString(),
        collections: {
          countries: countriesSnap.docs.map((d) => ({ id: d.id, ...stripTimestamps(d.data()) })),
          categories: categoriesSnap.docs.map((d) => ({ id: d.id, ...stripTimestamps(d.data()) })),
          channels: channelsSnap.docs.map((d) => ({ id: d.id, ...stripTimestamps(d.data()) })),
          stream_servers: serversSnap.docs.map((d) => ({ id: d.id, ...stripTimestamps(d.data()) })),
        },
        app_settings: settingsSnap.exists() ? stripTimestamps(settingsSnap.data()) : null,
      };

      const json = JSON.stringify(payload, null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const dateStr = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `ssm-tv-backup-${dateStr}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      const exportedIso = new Date().toISOString();
      setAutoBackup((prev) => {
        const next: AutoBackupConfig = { enabled: prev.enabled, lastBackupAt: exportedIso };
        writeAutoBackupConfig(next);
        return next;
      });

      setStatusMessage({
        type: 'ok',
        text: `${isAutomatic ? 'Automatic daily snapshot' : 'Exported backup'} saved with ${payload.collections.countries?.length || 0} countries, ${payload.collections.categories?.length || 0} categories, ${payload.collections.channels?.length || 0} channels, and ${payload.collections.stream_servers?.length || 0} server slots.`,
      });
    } catch (error) {
      setStatusMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to export Firestore backup.',
      });
    } finally {
      setExporting(false);
    }
  }, []);

  const toggleAutoBackup = (enabled: boolean) => {
    setAutoBackup((prev) => {
      const next: AutoBackupConfig = { enabled, lastBackupAt: prev.lastBackupAt };
      writeAutoBackupConfig(next);
      return next;
    });
  };

  useEffect(() => {
    if (!autoBackup.enabled || exporting) return;
    const lastMs = autoBackup.lastBackupAt ? Date.parse(autoBackup.lastBackupAt) : 0;
    if (!Number.isFinite(lastMs) || Date.now() - lastMs >= AUTO_BACKUP_INTERVAL_MS) {
      void handleExport(true);
    }
  }, [autoBackup.enabled, autoBackup.lastBackupAt, exporting, handleExport]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setStatusMessage(null);
    setParsedBackup(null);
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 15 * 1024 * 1024) {
      setStatusMessage({ type: 'error', text: 'Backup file exceeds the 15 MB limit.' });
      return;
    }

    try {
      const text = await file.text();
      const json = JSON.parse(text) as Partial<BackupPayload>;
      if (!json || typeof json !== 'object' || !json.collections || typeof json.collections !== 'object') {
        throw new Error('Invalid backup format: missing "collections" object.');
      }
      setParsedBackup({
        app: typeof json.app === 'string' ? json.app : 'Unknown',
        version: typeof json.version === 'number' ? json.version : 1,
        exportedAt: typeof json.exportedAt === 'string' ? json.exportedAt : '',
        collections: {
          countries: Array.isArray(json.collections.countries) ? json.collections.countries : [],
          categories: Array.isArray(json.collections.categories) ? json.collections.categories : [],
          channels: Array.isArray(json.collections.channels) ? json.collections.channels : [],
          stream_servers: Array.isArray(json.collections.stream_servers)
            ? json.collections.stream_servers
            : [],
        },
        app_settings:
          json.app_settings && typeof json.app_settings === 'object' ? json.app_settings : null,
      });
    } catch (error) {
      setStatusMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Could not parse backup JSON file.',
      });
    }
  };

  const handleRestore = async () => {
    if (!parsedBackup) return;
    setRestoring(true);
    setStatusMessage(null);
    let created = 0;
    let updated = 0;
    let skipped = 0;

    try {
      type Op = {
        mode: 'set' | 'update';
        col: string;
        id: string;
        data: Record<string, unknown>;
      };
      const ops: Op[] = [];

      const prepareItems = async (
        colName: string,
        rows: Array<Record<string, unknown>>,
        mapper: (raw: Record<string, unknown>, id: string) => Record<string, unknown> | null,
      ) => {
        for (const raw of rows) {
          const id = typeof raw.id === 'string' ? raw.id.trim() : '';
          if (!id || !VALID_ID_RE.test(id)) {
            skipped += 1;
            continue;
          }
          const mapped = mapper(raw, id);
          if (!mapped) {
            skipped += 1;
            continue;
          }
          const snap = await getDoc(doc(db, colName, id));
          if (snap.exists()) {
            if (!overwriteExisting) {
              skipped += 1;
              continue;
            }
            const { id: _ignored, ...updateData } = mapped;
            void _ignored;
            ops.push({ mode: 'update', col: colName, id, data: updateData });
            updated += 1;
          } else {
            ops.push({ mode: 'set', col: colName, id, data: mapped });
            created += 1;
          }
        }
      };

      await prepareItems('countries', parsedBackup.collections.countries || [], (raw, id) => {
        if (id.length > 64 || typeof raw.name !== 'string' || typeof raw.code !== 'string') return null;
        return {
          id,
          name: raw.name.slice(0, 80),
          code: raw.code.slice(0, 10),
          region: typeof raw.region === 'string' ? raw.region.slice(0, 60) : '',
          sortOrder: typeof raw.sortOrder === 'number' ? raw.sortOrder : 99,
          isActive: typeof raw.isActive === 'boolean' ? raw.isActive : true,
        };
      });

      await prepareItems('categories', parsedBackup.collections.categories || [], (raw, id) => {
        if (id.length > 64 || typeof raw.name !== 'string') return null;
        const slug =
          typeof raw.slug === 'string' && VALID_ID_RE.test(raw.slug) ? raw.slug.slice(0, 64) : id;
        return {
          id,
          name: raw.name.slice(0, 80),
          slug,
          description: typeof raw.description === 'string' ? raw.description.slice(0, 240) : '',
          sortOrder: typeof raw.sortOrder === 'number' ? raw.sortOrder : 99,
          isActive: typeof raw.isActive === 'boolean' ? raw.isActive : true,
        };
      });

      await prepareItems('channels', parsedBackup.collections.channels || [], (raw, id) => {
        if (id.length > 80 || typeof raw.name !== 'string') return null;
        const streamFormat =
          raw.streamFormat === 'HLS' || raw.streamFormat === 'MP4' || raw.streamFormat === 'DASH'
            ? raw.streamFormat
            : 'NONE';
        const status =
          raw.status === 'online' ||
          raw.status === 'offline' ||
          raw.status === 'no_stream' ||
          raw.status === 'drm_protected' ||
          raw.status === 'error' ||
          raw.status === 'checking'
            ? raw.status
            : 'no_stream';
        return {
          id,
          name: raw.name.slice(0, 120),
          logoUrl: sanitizeSafeUrl(raw.logoUrl, 512),
          countryId: typeof raw.countryId === 'string' ? raw.countryId.slice(0, 64) : 'other-countries',
          countryName: typeof raw.countryName === 'string' ? raw.countryName.slice(0, 80) : 'Other Countries',
          language: typeof raw.language === 'string' ? raw.language.slice(0, 60) : 'International',
          categoryId:
            typeof raw.categoryId === 'string' ? raw.categoryId.slice(0, 64) : 'general-entertainment',
          categoryName:
            typeof raw.categoryName === 'string' ? raw.categoryName.slice(0, 80) : 'General Entertainment',
          broadcaster: typeof raw.broadcaster === 'string' ? raw.broadcaster.slice(0, 120) : raw.name.slice(0, 120),
          description: typeof raw.description === 'string' ? raw.description.slice(0, 1200) : '',
          officialWebsiteUrl: sanitizeSafeUrl(raw.officialWebsiteUrl, 512),
          streamFormat,
          status,
          isActive: typeof raw.isActive === 'boolean' ? raw.isActive : true,
          isFeatured: typeof raw.isFeatured === 'boolean' ? raw.isFeatured : false,
          sortOrder: typeof raw.sortOrder === 'number' ? raw.sortOrder : 99,
          activeServerCount: typeof raw.activeServerCount === 'number' ? raw.activeServerCount : 0,
        };
      });

      await prepareItems('stream_servers', parsedBackup.collections.stream_servers || [], (raw, id) => {
        if (id.length > 100 || typeof raw.channelId !== 'string' || raw.channelId.length > 80) return null;
        const slot = typeof raw.serverSlot === 'number' ? Math.min(5, Math.max(1, raw.serverSlot)) : 1;
        const proto = raw.protocol === 'MP4' || raw.protocol === 'DASH' ? raw.protocol : 'HLS';
        const lastStatus =
          raw.lastStatus === 'online' ||
          raw.lastStatus === 'offline' ||
          raw.lastStatus === 'no_stream' ||
          raw.lastStatus === 'drm_protected' ||
          raw.lastStatus === 'error' ||
          raw.lastStatus === 'unchecked' ||
          raw.lastStatus === 'expired'
            ? raw.lastStatus
            : 'unchecked';
        return {
          id,
          channelId: raw.channelId,
          serverSlot: slot,
          serverName: typeof raw.serverName === 'string' ? raw.serverName.slice(0, 80) : `Server ${slot}`,
          streamUrl: sanitizeSafeUrl(raw.streamUrl, 1024),
          protocol: proto,
          quality: typeof raw.quality === 'string' ? raw.quality.slice(0, 32) : 'Auto',
          priority: typeof raw.priority === 'number' ? Math.min(10, Math.max(1, raw.priority)) : slot,
          isActive: typeof raw.isActive === 'boolean' ? raw.isActive : false,
          userAgent: typeof raw.userAgent === 'string' ? raw.userAgent.slice(0, 256) : '',
          referer: sanitizeSafeUrl(raw.referer, 512),
          customHeaders: typeof raw.customHeaders === 'string' ? raw.customHeaders.slice(0, 1024) : '',
          lastStatus,
        };
      });

      // Commit in safe chunks
      for (let i = 0; i < ops.length; i += 180) {
        const chunk = ops.slice(i, i + 180);
        const batch = writeBatch(db);
        for (const op of chunk) {
          const ref = doc(db, op.col, op.id);
          if (op.mode === 'set') {
            batch.set(ref, {
              ...op.data,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else {
            // For stream_servers, channelId cannot change on update per rules
            const payload = { ...op.data };
            if (op.col === 'stream_servers') delete payload.channelId;
            batch.update(ref, {
              ...payload,
              updatedAt: serverTimestamp(),
            });
          }
        }
        await batch.commit();
      }

      setStatusMessage({
        type: 'ok',
        text: `Restore complete: ${created} created, ${updated} updated, ${skipped} skipped.`,
      });
    } catch (error) {
      setStatusMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Restore failed.',
      });
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-white flex items-center gap-2.5">
          <Archive className="w-6 h-6 text-cyan-400" />
          Backup &amp; Restore
        </h1>
        <p className="text-sm text-slate-400 mt-1">
          Export your Firestore directory (countries, categories, channels, server slots, and app settings) as JSON or restore from a previous backup.
        </p>
      </div>

      {statusMessage && (
        <div
          className={`flex items-start gap-2.5 p-3.5 rounded-xl border text-xs ${
            statusMessage.type === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
          }`}
        >
          {statusMessage.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
          ) : (
            <XCircle className="w-4 h-4 shrink-0 text-rose-400" />
          )}
          <span>{statusMessage.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Export */}
        <section className="bg-[#081022] border border-[#162344] rounded-2xl p-6 space-y-4">
          <div className="space-y-1">
            <h2 className="font-display text-lg font-semibold text-white">Export Directory Backup</h2>
            <p className="text-xs text-slate-400">
              Downloads a portable JSON snapshot of countries, categories, channels, stream server configurations, and global settings. User accounts and reports are excluded for privacy.
            </p>
          </div>
          <button
            onClick={() => void handleExport(false)}
            disabled={exporting}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-[#040711] text-sm font-semibold cursor-pointer"
          >
            {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            Download JSON Backup
          </button>

          <div className="pt-4 border-t border-[#162344] space-y-2.5">
            <label className="flex items-start gap-2.5 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={autoBackup.enabled}
                onChange={(e) => toggleAutoBackup(e.target.checked)}
                className="accent-cyan-500 mt-0.5"
              />
              <span>
                <span className="font-semibold text-white">Automatic Daily Snapshot Backup</span>
                <span className="block text-[11px] text-slate-400 mt-0.5">
                  When enabled, downloads a fresh dated JSON backup once every 24 hours whenever this Admin Backup page is opened in your browser (local browser trigger, no cloud cron).
                </span>
              </span>
            </label>
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <Clock className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <span>
                Last backup:{' '}
                <span className="text-slate-200">
                  {autoBackup.lastBackupAt ? new Date(autoBackup.lastBackupAt).toLocaleString() : 'Never exported in this browser'}
                </span>
              </span>
            </div>
          </div>
        </section>

        {/* Restore */}
        <section className="bg-[#081022] border border-[#162344] rounded-2xl p-6 space-y-4">
          <div className="space-y-1">
            <h2 className="font-display text-lg font-semibold text-white">Restore from Backup</h2>
            <p className="text-xs text-slate-400">
              Select a JSON file exported from SSM TV. By default, existing records are preserved and only missing entries are added.
            </p>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={(e) => void handleFileChange(e)}
            className="block w-full text-xs text-slate-300 file:mr-3 file:py-2 file:px-3.5 file:rounded-lg file:border file:border-[#1a2b52] file:text-xs file:font-semibold file:bg-[#0d1730] file:text-cyan-200 hover:file:bg-[#13254a] cursor-pointer"
          />

          {parsedBackup && (
            <div className="p-4 rounded-xl bg-[#0b152c] border border-[#1a2b52] space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-white">{parsedBackup.app} Snapshot</span>
                {parsedBackup.exportedAt && (
                  <span className="text-slate-400">{parsedBackup.exportedAt.slice(0, 10)}</span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2 text-slate-300 tabular-nums">
                <div>Countries: {parsedBackup.collections.countries?.length || 0}</div>
                <div>Categories: {parsedBackup.collections.categories?.length || 0}</div>
                <div>Channels: {parsedBackup.collections.channels?.length || 0}</div>
                <div>Stream Servers: {parsedBackup.collections.stream_servers?.length || 0}</div>
              </div>

              <label className="flex items-start gap-2 pt-2 border-t border-[#162344] text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={overwriteExisting}
                  onChange={(e) => setOverwriteExisting(e.target.checked)}
                  className="accent-cyan-500 mt-0.5"
                />
                <span>
                  Overwrite matching existing records (leave unchecked to preserve manually edited channels)
                </span>
              </label>

              {overwriteExisting && (
                <div className="flex items-start gap-2 text-[11px] text-amber-300">
                  <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>Matching IDs in Firestore will be updated with fields from the backup file.</span>
                </div>
              )}

              <button
                onClick={() => void handleRestore()}
                disabled={restoring}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-[#040711] font-semibold cursor-pointer"
              >
                {restoring ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                Restore Backup
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
