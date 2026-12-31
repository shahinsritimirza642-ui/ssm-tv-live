import React, { useState } from 'react';
import { Edit3, Plus, Save, Trash2, X } from 'lucide-react';
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { useCatalog } from '../../context/CatalogContext';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { slugifyId } from '../../lib/validators';
import type { Country } from '../../types/tv';

export const AdminCountries: React.FC = () => {
  const { countries } = useCatalog();
  const [editing, setEditing] = useState<Country | null>(null);
  const [open, setOpen] = useState(false);

  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [region, setRegion] = useState('');
  const [sortOrder, setSortOrder] = useState(1);
  const [isActive, setIsActive] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const startNew = () => {
    setEditing(null);
    setName('');
    setCode('');
    setRegion('');
    setSortOrder(countries.length + 1);
    setIsActive(true);
    setError(null);
    setOpen(true);
  };

  const startEdit = (c: Country) => {
    setEditing(c);
    setName(c.name);
    setCode(c.code);
    setRegion(c.region || '');
    setSortOrder(c.sortOrder);
    setIsActive(c.isActive);
    setError(null);
    setOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const id = editing ? editing.id : slugifyId(name, 64);
    try {
      if (editing) {
        await updateDoc(doc(db, 'countries', id), {
          name: name.trim().slice(0, 80),
          code: code.trim().toUpperCase().slice(0, 10),
          region: region.trim().slice(0, 60),
          sortOrder: Number(sortOrder) || 1,
          isActive,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(doc(db, 'countries', id), {
          id,
          name: name.trim().slice(0, 80),
          code: code.trim().toUpperCase().slice(0, 10),
          region: region.trim().slice(0, 60),
          sortOrder: Number(sortOrder) || 1,
          isActive,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      setOpen(false);
    } catch (err) {
      try {
        handleFirestoreError(err, editing ? OperationType.UPDATE : OperationType.CREATE, `countries/${id}`);
      } catch (wrapped) {
        setError(wrapped instanceof Error ? wrapped.message : 'Failed to save country.');
      }
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'countries', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `countries/${id}`);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">Countries</h1>
          <p className="text-sm text-slate-400 mt-1">Manage country sections shown across SSM TV.</p>
        </div>
        <button
          onClick={startNew}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#040711] font-semibold text-sm cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Add Country
        </button>
      </div>

      <div className="bg-[#081022] border border-[#162344] rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#14203d] text-xs text-slate-400">
                <th className="py-3 px-5 font-medium">Order</th>
                <th className="py-3 px-4 font-medium">Country</th>
                <th className="py-3 px-4 font-medium">Code</th>
                <th className="py-3 px-4 font-medium">Region</th>
                <th className="py-3 px-4 font-medium">Visible</th>
                <th className="py-3 px-5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#121f3d]">
              {countries.map((c) => (
                <tr key={c.id} className="hover:bg-[#0c1630]">
                  <td className="py-3 px-5 font-mono text-xs text-slate-400 tabular-nums">{c.sortOrder}</td>
                  <td className="py-3 px-4 font-medium text-white">{c.name}</td>
                  <td className="py-3 px-4 font-mono text-xs text-cyan-300">{c.code}</td>
                  <td className="py-3 px-4 text-slate-400">{c.region || '—'}</td>
                  <td className="py-3 px-4 text-xs text-slate-300">{c.isActive ? 'Active' : 'Hidden'}</td>
                  <td className="py-3 px-5 text-right whitespace-nowrap">
                    <button onClick={() => startEdit(c)} className="p-1.5 text-cyan-300 hover:bg-cyan-500/10 rounded-lg cursor-pointer">
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button onClick={() => void handleDelete(c.id)} className="p-1.5 text-rose-400 hover:bg-rose-500/10 rounded-lg ml-1 cursor-pointer">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {open && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#081022] border border-[#1a2b52] rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-white">
                {editing ? 'Edit Country' : 'Add Country'}
              </h2>
              <button onClick={() => setOpen(false)} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
              <div>
                <label className="block text-xs text-slate-300 mb-1">Country Name</label>
                <input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className="w-full px-3 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-300 mb-1">Code</label>
                  <input required maxLength={10} value={code} onChange={(e) => setCode(e.target.value)} placeholder="BD" className="w-full px-3 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white font-mono" />
                </div>
                <div>
                  <label className="block text-xs text-slate-300 mb-1">Sort Order</label>
                  <input type="number" value={sortOrder} onChange={(e) => setSortOrder(Number(e.target.value))} className="w-full px-3 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white font-mono" />
                </div>
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Region</label>
                <input maxLength={60} value={region} onChange={(e) => setRegion(e.target.value)} placeholder="South Asia" className="w-full px-3 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white" />
              </div>
              <label className="inline-flex items-center gap-2 text-sm text-slate-300 cursor-pointer">
                <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} className="accent-cyan-500" />
                Active in public directory
              </label>
              {error && <p className="text-xs text-rose-400">{error}</p>}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setOpen(false)} className="px-4 py-2 text-sm text-slate-300 cursor-pointer">Cancel</button>
                <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-cyan-500 text-[#040711] font-semibold text-sm cursor-pointer">
                  <Save className="w-4 h-4" />
                  Save
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
