import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useCatalog } from '../context/CatalogContext';
import type { Channel, ReportReason } from '../types/tv';

interface ReportModalProps {
  channel: Channel;
  activeServerSlot?: number;
  onClose: () => void;
}

const REASONS: Array<{ value: ReportReason; label: string }> = [
  { value: 'offline', label: 'Stream is offline' },
  { value: 'buffering', label: 'Constant buffering' },
  { value: 'expired_url', label: 'Expired / broken URL' },
  { value: 'broken_audio', label: 'Missing or broken audio' },
  { value: 'wrong_channel', label: 'Wrong channel feed' },
  { value: 'other', label: 'Other issue' },
];

export const ReportModal: React.FC<ReportModalProps> = ({ channel, activeServerSlot, onClose }) => {
  const { user } = useAuth();
  const { submitReport } = useCatalog();

  const [reason, setReason] = useState<ReportReason>('offline');
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await submitReport({
        channel,
        serverSlot: activeServerSlot,
        reason,
        details: details.trim() || `Reported issue on ${channel.name}.`,
      });
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit report.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#081022] border border-[#1a2b52] rounded-2xl p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-display text-lg font-semibold text-white">Report Stream Issue</h3>
          <button
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 text-slate-400 hover:text-white rounded-lg cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {!user ? (
          <div className="space-y-4">
            <p className="text-sm text-slate-300">
              Sign in to report a broken or offline stream for <strong className="text-white">{channel.name}</strong> so administrators can track and review your report.
            </p>
            <div className="flex items-center justify-end gap-3">
              <button onClick={onClose} className="px-4 py-2 text-sm text-slate-300 hover:text-white cursor-pointer">
                Cancel
              </button>
              <Link
                to="/login"
                onClick={onClose}
                className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#040711] font-semibold text-sm transition-colors"
              >
                Sign In
              </Link>
            </div>
          </div>
        ) : done ? (
          <div className="text-center py-4 space-y-3">
            <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto" />
            <p className="text-base font-medium text-white">Report submitted</p>
            <p className="text-sm text-slate-400">
              Thank you. SSM TV administrators will review {channel.name}.
            </p>
            <button
              onClick={onClose}
              className="mt-2 px-5 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#040711] font-semibold text-sm cursor-pointer"
            >
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            <p className="text-xs text-slate-400">
              Channel: <span className="text-slate-200 font-medium">{channel.name}</span>
              {activeServerSlot ? ` · Server ${activeServerSlot}` : ''}
            </p>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Issue Type</label>
              <select
                value={reason}
                onChange={(e) => setReason(e.target.value as ReportReason)}
                className="w-full px-3 py-2.5 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white focus:outline-none focus:border-cyan-500"
              >
                {REASONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Details</label>
              <textarea
                rows={3}
                maxLength={1000}
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                placeholder="Describe what happened (error message, buffering, audio issue)..."
                className="w-full px-3 py-2.5 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500 resize-none"
              />
            </div>

            {error && (
              <div className="flex items-start gap-2 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg p-3">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm text-slate-300 hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-[#040711] font-semibold text-sm transition-colors cursor-pointer"
              >
                {submitting ? 'Sending...' : 'Submit Report'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
