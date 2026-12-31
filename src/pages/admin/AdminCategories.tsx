import React, { useState } from 'react';
import { Edit3, Plus, Save, Trash2, X } from 'lucide-react';
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { useCatalog } from '../../context/CatalogContext';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { slugifyId } from '../../lib/validators';
import type { Category } from '../../types/tv';

export const AdminCategories: React.FC = () => {
  const { categories } = useCatalog();
  const [editing, setEditing] = useState<Category | null>(null);
  const [open, setOpen] = useState(false);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [sortOrder, setSortOrder] = useState(1);
  const [isActive, setIsActive] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const startNew = () => {
    setEditing(null);
    setName('');
    setDescription('');
    setSortOrder(categories.length + 1);
    setIsActive(true);
    setError(null);
    setOpen(true);
  };

  const startEdit = (cat: Category) => {
    setEditing(cat);
    setName(cat.name);
    setDescription(cat.description || '');
    setSortOrder(cat.sortOrder);
    setIsActive(cat.isActive);
    setError(null);
    setOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const id = editing ? editing.id : slugifyId(name, 64);
    try {
      if (editing) {
        await updateDoc(doc(db, 'categories', id), {
          name: name.trim().slice(0, 80),
          slug: slugifyId(name, 64),
          description: description.trim().slice(0, 240),
          sortOrder: Number(sortOrder) || 1,
          isActive,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(doc(db, 'categories', id), {
          id,
          name: name.trim().slice(0, 80),
          slug: id,
          description: description.trim().slice(0, 240),
          sortOrder: Number(sortOrder) || 1,
          isActive,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      setOpen(false);
    } catch (err) {
      try {
        handleFirestoreError(err, editing ? OperationType.UPDATE : OperationType.CREATE, `categories/${id}`);
      } catch (wrapped) {
        setError(wrapped instanceof Error ? wrapped.message : 'Failed to save category.');
      }
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'categories', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `categories/${id}`);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">Categories</h1>
          <p className="text-sm text-slate-400 mt-1">Create and organize custom channel genres.</p>
        </div>
        <button
          onClick={startNew}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#040711] font-semibold text-sm cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Add Category
        </button>
      </div>

      <div className="bg-[#081022] border border-[#162344] rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#14203d] text-xs text-slate-400">
                <th className="py-3 px-5 font-medium">Order</th>
                <th className="py-3 px-4 font-medium">Name</th>
                <th className="py-3 px-4 font-medium">Description</th>
                <th className="py-3 px-4 font-medium">Visible</th>
                <th className="py-3 px-5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#121f3d]">
              {categories.map((cat) => (
                <tr key={cat.id} className="hover:bg-[#0c1630]">
                  <td className="py-3 px-5 font-mono text-xs text-slate-400 tabular-nums">{cat.sortOrder}</td>
                  <td className="py-3 px-4 font-medium text-white">{cat.name}</td>
                  <td className="py-3 px-4 text-slate-400 text-xs">{cat.description || '—'}</td>
                  <td className="py-3 px-4 text-xs text-slate-300">{cat.isActive ? 'Active' : 'Hidden'}</td>
                  <td className="py-3 px-5 text-right whitespace-nowrap">
                    <button onClick={() => startEdit(cat)} className="p-1.5 text-cyan-300 hover:bg-cyan-500/10 rounded-lg cursor-pointer">
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button onClick={() => void handleDelete(cat.id)} className="p-1.5 text-rose-400 hover:bg-rose-500/10 rounded-lg ml-1 cursor-pointer">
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
                {editing ? 'Edit Category' : 'Add Category'}
              </h2>
              <button onClick={() => setOpen(false)} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
              <div>
                <label className="block text-xs text-slate-300 mb-1">Category Name</label>
                <input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className="w-full px-3 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white" />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Description</label>
                <input maxLength={240} value={description} onChange={(e) => setDescription(e.target.value)} className="w-full px-3 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white" />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Sort Order</label>
                <input type="number" value={sortOrder} onChange={(e) => setSortOrder(Number(e.target.value))} className="w-full px-3 py-2 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white font-mono" />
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
