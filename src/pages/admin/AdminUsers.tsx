import React, { useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { ShieldCheck, ShieldOff } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { AdminRecord, UserProfile } from '../../types/tv';

export const AdminUsers: React.FC = () => {
  const { user, isBootstrappedOwner } = useAuth();
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [admins, setAdmins] = useState<AdminRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const [uSnap, aSnap] = await Promise.all([
        getDocs(query(collection(db, 'users'), limit(200))),
        getDocs(query(collection(db, 'admins'), limit(50))),
      ]);
      setUsers(uSnap.docs.map((d) => d.data() as UserProfile));
      setAdmins(aSnap.docs.map((d) => d.data() as AdminRecord));
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'users');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const adminUids = new Set(admins.map((a) => a.uid));

  const toggleStatus = async (u: UserProfile) => {
    const nextStatus = u.status === 'active' ? 'suspended' : 'active';
    try {
      await updateDoc(doc(db, 'users', u.uid), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      setUsers((prev) => prev.map((x) => (x.uid === u.uid ? { ...x, status: nextStatus } : x)));
      setNotice(`${u.displayName} marked ${nextStatus}.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${u.uid}`);
    }
  };

  const toggleAdminRole = async (u: UserProfile) => {
    if (!isBootstrappedOwner) {
      setNotice('Only the primary owner can promote or revoke administrators.');
      return;
    }
    if (u.uid === user?.uid) return;
    try {
      if (adminUids.has(u.uid)) {
        await deleteDoc(doc(db, 'admins', u.uid));
        await updateDoc(doc(db, 'users', u.uid), { role: 'user', updatedAt: serverTimestamp() });
        setNotice(`Revoked admin access for ${u.email}.`);
      } else {
        await setDoc(doc(db, 'admins', u.uid), {
          uid: u.uid,
          email: u.email,
          displayName: u.displayName,
          level: 'admin',
          createdBy: user?.uid || 'owner',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await updateDoc(doc(db, 'users', u.uid), { role: 'admin', updatedAt: serverTimestamp() });
        setNotice(`Granted admin access to ${u.email}.`);
      }
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `admins/${u.uid}`);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-white">Users &amp; Administrators</h1>
        <p className="text-sm text-slate-400 mt-1">Manage viewer accounts and authorized administrators.</p>
      </div>

      {notice && (
        <div className="rounded-lg bg-cyan-500/10 border border-cyan-500/25 px-4 py-2.5 text-xs text-cyan-200">
          {notice}
        </div>
      )}

      <div className="bg-[#081022] border border-[#162344] rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#14203d] text-xs text-slate-400">
                <th className="py-3 px-5 font-medium">User</th>
                <th className="py-3 px-4 font-medium">Email</th>
                <th className="py-3 px-4 font-medium">Role</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#121f3d]">
              {loading ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-400 text-xs">
                    Loading users...
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-400 text-xs">
                    No registered users found yet.
                  </td>
                </tr>
              ) : (
                users.map((u) => {
                  const isUserAdmin = adminUids.has(u.uid) || u.role === 'admin';
                  return (
                    <tr key={u.uid} className="hover:bg-[#0c1630]">
                      <td className="py-3 px-5 font-medium text-white">{u.displayName}</td>
                      <td className="py-3 px-4 text-slate-300 text-xs font-mono">{u.email}</td>
                      <td className="py-3 px-4 text-xs text-cyan-300">
                        {isUserAdmin ? 'Admin' : 'User'}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-300">{u.status}</td>
                      <td className="py-3 px-5 text-right whitespace-nowrap space-x-2">
                        {u.uid !== user?.uid && (
                          <>
                            <button
                              onClick={() => void toggleStatus(u)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#0d1730] border border-[#1a2b52] text-xs text-slate-200 hover:border-amber-500/40 cursor-pointer"
                            >
                              {u.status === 'active' ? 'Suspend' : 'Activate'}
                            </button>
                            {isBootstrappedOwner && (
                              <button
                                onClick={() => void toggleAdminRole(u)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0d1730] border border-cyan-500/30 text-xs text-cyan-200 cursor-pointer"
                              >
                                {isUserAdmin ? <ShieldOff className="w-3.5 h-3.5" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                                {isUserAdmin ? 'Revoke' : 'Make Admin'}
                              </button>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
