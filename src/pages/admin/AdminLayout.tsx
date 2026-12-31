import React, { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  Archive,
  ArrowLeft,
  Bot,
  Download,
  DownloadCloud,
  Flag,
  FolderKanban,
  Globe,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  ShieldAlert,
  Tv,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useCatalog } from '../../context/CatalogContext';
import { BrandLogo } from '../../components/BrandLogo';

const NAV_ITEMS = [
  { to: '/admin', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/admin/assistant', label: 'Monitor Assistant', icon: Bot, end: false },
  { to: '/admin/channels', label: 'Channels & Servers', icon: Tv, end: false },
  { to: '/admin/import', label: 'Import Channels', icon: DownloadCloud, end: false },
  { to: '/admin/countries', label: 'Countries', icon: Globe, end: false },
  { to: '/admin/categories', label: 'Categories', icon: FolderKanban, end: false },
  { to: '/admin/users', label: 'Users & Admins', icon: Users, end: false },
  { to: '/admin/reports', label: 'Reports', icon: Flag, end: false },
  { to: '/admin/backup', label: 'Backup & Restore', icon: Archive, end: false },
  { to: '/admin/settings', label: 'App Settings', icon: Settings, end: false },
];

export const AdminLayout: React.FC = () => {
  const { user, authReady, isAdmin, signInWithGoogle, logout } = useAuth();
  const { appSettings } = useCatalog();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#040711] flex items-center justify-center text-sm text-slate-400">
        Verifying administrator session...
      </div>
    );
  }

  if (!user || !isAdmin) {
    return (
      <div className="min-h-screen bg-[#040711] text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#081022] border border-[#172546] rounded-2xl p-7 text-center space-y-5">
          <div className="w-12 h-12 mx-auto rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-center text-amber-400">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-display text-2xl font-bold text-white">
              {user ? 'Admin Access Required' : `${appSettings.appName} Admin Sign In`}
            </h1>
            <p className="text-sm text-slate-400">
              {user
                ? `Signed in as ${user.email}. Only verified administrators listed in Firestore can manage channels and settings.`
                : 'Sign in with an authorized administrator Google or email account to manage SSM TV.'}
            </p>
          </div>

          <div className="space-y-2.5 pt-2">
            {!user ? (
              <>
                <button
                  onClick={() => void signInWithGoogle()}
                  className="w-full py-2.5 px-4 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#040711] font-semibold text-sm transition-colors cursor-pointer"
                >
                  Sign In with Google
                </button>
                <Link
                  to="/login"
                  className="block w-full py-2.5 px-4 rounded-lg bg-[#0d1730] border border-[#1a2b52] hover:border-cyan-500/40 text-slate-200 font-medium text-sm transition-colors"
                >
                  Sign In with Email
                </Link>
              </>
            ) : (
              <button
                onClick={() => void logout()}
                className="w-full py-2.5 px-4 rounded-lg bg-[#0d1730] border border-[#1a2b52] hover:border-rose-500/40 text-slate-200 font-medium text-sm cursor-pointer"
              >
                Sign Out &amp; Switch Account
              </button>
            )}
            <Link
              to="/"
              className="inline-flex items-center justify-center gap-1.5 text-xs text-slate-400 hover:text-white pt-2"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Return to Public App
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const navClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
      isActive
        ? 'bg-cyan-500/15 text-cyan-200 border border-cyan-500/25'
        : 'text-slate-400 hover:text-white hover:bg-white/5 border border-transparent'
    }`;

  return (
    <div className="min-h-screen bg-[#040711] text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex flex-col w-64 bg-[#060b18] border-r border-[#14203d] sticky top-0 h-screen shrink-0">
        <div className="h-16 px-5 border-b border-[#14203d] flex items-center justify-between">
          <Link to="/">
            <BrandLogo logoUrl={appSettings.appLogoUrl} name={`${appSettings.appName}`} size="sm" />
          </Link>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end} className={navClass}>
              <item.icon className="w-4 h-4 shrink-0" />
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="p-3 border-t border-[#14203d] space-y-2">
          <div className="px-3 py-2 text-xs text-slate-400 truncate">{user.email}</div>
          <Link
            to="/download"
            className="flex items-center justify-center gap-1.5 w-full py-2 px-3 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-xs font-semibold text-cyan-200 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Download Page &amp; Link
          </Link>
          <div className="flex gap-2">
            <Link
              to="/"
              className="flex-1 py-2 px-3 rounded-lg bg-[#0d1730] border border-[#1a2b52] text-xs font-medium text-slate-200 hover:text-white text-center"
            >
              Public App
            </Link>
            <button
              onClick={() => void logout().then(() => navigate('/'))}
              title="Logout"
              aria-label="Logout"
              className="p-2 rounded-lg bg-[#0d1730] border border-[#1a2b52] text-slate-300 hover:text-rose-400 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Sidebar Drawer */}
      {sidebarOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div className="fixed inset-0 bg-black/70" onClick={() => setSidebarOpen(false)} />
          <aside className="relative z-10 w-64 bg-[#060b18] border-r border-[#14203d] flex flex-col h-full">
            <div className="h-16 px-4 border-b border-[#14203d] flex items-center justify-between">
              <BrandLogo logoUrl={appSettings.appLogoUrl} name={appSettings.appName} size="sm" />
              <button
                onClick={() => setSidebarOpen(false)}
                aria-label="Close menu"
                className="p-1.5 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
              {NAV_ITEMS.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={() => setSidebarOpen(false)}
                  className={navClass}
                >
                  <item.icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </NavLink>
              ))}
            </nav>
            <div className="p-3 border-t border-[#14203d] space-y-2">
              <Link
                to="/download"
                onClick={() => setSidebarOpen(false)}
                className="flex items-center justify-center gap-1.5 w-full py-2 px-3 rounded-lg bg-cyan-500/15 border border-cyan-500/30 text-xs font-semibold text-cyan-200"
              >
                <Download className="w-3.5 h-3.5" />
                Download Page &amp; Link
              </Link>
              <button
                onClick={() => void logout().then(() => navigate('/'))}
                className="w-full py-2 rounded-lg bg-[#0d1730] border border-[#1a2b52] text-xs text-rose-300 cursor-pointer"
              >
                Sign Out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 px-4 sm:px-6 bg-[#060b18]/90 backdrop-blur-md border-b border-[#14203d] sticky top-0 z-30 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setSidebarOpen(true)}
              aria-label="Open menu"
              className="lg:hidden p-2 rounded-lg text-slate-300 hover:bg-white/5 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-sm font-medium text-slate-300 truncate">
              {appSettings.appName} Admin Console
            </span>
          </div>

          <Link
            to="/account"
            className="text-xs font-medium text-cyan-300 hover:text-cyan-200 whitespace-nowrap"
          >
            Profile &amp; Password
          </Link>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
};
