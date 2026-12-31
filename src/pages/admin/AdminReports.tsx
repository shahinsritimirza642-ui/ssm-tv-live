import React, { useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import { Trash2 } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { ReportStatus, StreamReport } from '../../types/tv';

export const AdminReports: React.FC = () => {
  const [reports, setReports] = useState<StreamReport[]>([]);
  const [loading, setLoading] = useState(true);

  const loadReports = async () => {
    setLoading(true);
    try {
      const snap = await getDocs(query(collection(db, 'reports'), limit(200)));
      const list = snap.docs.map((d) => d.data() as StreamReport);
      list.sort((a, b) => {
        const ta = (a.createdAt as { toMillis?: () => number })?.toMillis?.() ?? 0;
        const tb = (b.createdAt as { toMillis?: () => number })?.toMillis?.() ?? 0;
        return tb - ta;
      });
      setReports(list);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'reports');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadReports();
  }, []);

  const updateStatus = async (r: StreamReport, nextStatus: ReportStatus) => {
    try {
      await updateDoc(doc(db, 'reports', r.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      setReports((prev) => prev.map((x) => (x.id === r.id ? { ...x, status: nextStatus } : x)));
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `reports/${r.id}`);
    }
  };

  const removeReport = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'reports', id));
      setReports((prev) => prev.filter((x) => x.id !== id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `reports/${id}`);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-white">Stream Error Reports</h1>
        <p className="text-sm text-slate-400 mt-1">
          Review broken stream reports submitted by viewers and update their triage status.
        </p>
      </div>

      <div className="bg-[#081022] border border-[#162344] rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#14203d] text-xs text-slate-400">
                <th className="py-3 px-5 font-medium">Channel</th>
                <th className="py-3 px-4 font-medium">Issue</th>
                <th className="py-3 px-4 font-medium">Details</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#121f3d]">
              {loading ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-xs text-slate-400">
                    Loading reports...
                  </td>
                </tr>
              ) : reports.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-xs text-slate-400">
                    No stream reports submitted yet.
                  </td>
                </tr>
              ) : (
                reports.map((r) => (
                  <tr key={r.id} className="hover:bg-[#0c1630]">
                    <td className="py-3 px-5 font-medium text-white">
                      {r.channelName}
                      {r.serverSlot ? (
                        <span className="block text-xs text-slate-500 font-mono">Server {r.serverSlot}</span>
                      ) : null}
                    </td>
                    <td className="py-3 px-4 text-xs text-amber-300">{r.reason.replace('_', ' ')}</td>
                    <td className="py-3 px-4 text-xs text-slate-300 max-w-xs truncate">{r.details}</td>
                    <td className="py-3 px-4">
                      <select
                        value={r.status}
                        onChange={(e) => void updateStatus(r, e.target.value as ReportStatus)}
                        className="px-2.5 py-1.5 rounded-lg bg-[#040711] border border-[#1a2b52] text-xs text-white"
                      >
                        <option value="open">Open</option>
                        <option value="reviewing">Reviewing</option>
                        <option value="resolved">Resolved</option>
                        <option value="dismissed">Dismissed</option>
                      </select>
                    </td>
                    <td className="py-3 px-5 text-right">
                      <button
                        onClick={() => void removeReport(r.id)}
                        className="p-1.5 text-rose-400 hover:bg-rose-500/10 rounded-lg cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
