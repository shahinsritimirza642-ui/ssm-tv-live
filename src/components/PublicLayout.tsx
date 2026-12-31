import React from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import {
  Download,
  Home,
  Settings,
  Shield,
  Star,
  Trophy,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCatalog } from '../context/CatalogContext';
import { BrandLogo } from './BrandLogo';
import { OfflineIndicator } from './OfflineIndicator';
import { SupportChatWidget } from './SupportChatWidget';
import { AppUpdateToast } from './AppUpdateToast';
import { PWAInstallButton } from './PWAInstallButton';

interface PublicLayoutProps {
  children: React.ReactNode;
}

export const PublicLayout: React.FC<PublicLayoutProps> = ({ children }) => {
  const { user, isAdmin } = useAuth();
  const { appSettings } = useCatalog();
  const location = useLocation();
  const isPlayerRoute =
    location.pathname.startsWith('/channel/') || location.pathname.startsWith('/live-match');

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    `text-sm font-medium transition-colors whitespace-nowrap shrink-0 pb-0.5 ${
      isActive ? 'text-white border-b-2 border-rose-500' : 'text-slate-400 hover:text-white'
    }`;

  const mobileTabClass = ({ isActive }: { isActive: boolean }) =>
    `flex flex-col items-center justify-center gap-1 py-2 px-1 text-[10px] font-semibold transition-colors min-h-[52px] ${
      isActive ? 'text-rose-400' : 'text-slate-400 hover:text-slate-200'
    }`;

  return (
    <div className="min-h-screen bg-[#090b10] text-slate-100 flex flex-col">
      {/* Clean PlayZ TV Matte-Black Header (hidden on mobile player routes so video starts at top edge) */}
      <header
        className={`sticky top-0 z-40 h-14 sm:h-16 bg-[#090b10]/95 backdrop-blur-md border-b border-[#1f2636] ${
          isPlayerRoute ? 'hidden md:block' : ''
        }`}
      >
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-6">
          <Link
            to="/"
            className="shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 rounded-lg"
          >
            <BrandLogo logoUrl={appSettings.appLogoUrl} name={appSettings.appName} size="sm" />
          </Link>

          <nav className="hidden md:flex items-center gap-7">
            <NavLink to="/" end className={navLinkClass}>
              Live TV
            </NavLink>
            <NavLink to="/sports" className={navLinkClass}>
              Live Events
            </NavLink>
            <NavLink to="/favorites" className={navLinkClass}>
              Favorites
            </NavLink>
            <NavLink to="/download" className={navLinkClass}>
              Download
            </NavLink>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden sm:flex">
              <PWAInstallButton compact />
            </div>
            <Link
              to="/settings"
              aria-label="Settings"
              title="Settings"
              className="w-9 h-9 rounded-full flex items-center justify-center text-slate-300 hover:text-white bg-[#141925] hover:bg-[#1e2536] border border-[#242c40] transition-colors"
            >
              <Settings className="w-4 h-4" />
            </Link>
            <Link
              to={isAdmin ? '/admin' : user ? '/account' : '/login'}
              className="inline-flex items-center justify-center px-4 py-1.5 sm:py-2 rounded-full bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs sm:text-sm transition-colors whitespace-nowrap shrink-0"
            >
              {isAdmin ? 'Admin' : user ? 'Account' : 'Sign In'}
            </Link>
          </div>
        </div>
      </header>

      <main className={`flex-1 w-full ${isPlayerRoute ? 'pb-4 md:pb-8' : 'pb-20 md:pb-8'}`}>{children}</main>

      {/* Quiet Desktop Footer */}
      <footer className="hidden md:block border-t border-[#1b2231] bg-[#07090d]">
        <div className="max-w-7xl mx-auto px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3 text-xs text-slate-500">
            <span className="font-display font-semibold text-slate-300">{appSettings.appName}</span>
            <span aria-hidden="true">·</span>
            <span>© {new Date().getFullYear()} {appSettings.appName}</span>
          </div>
          <div className="flex items-center gap-5 text-xs text-slate-400">
            <Link to="/download" className="hover:text-white transition-colors whitespace-nowrap">
              Download App
            </Link>
            <Link to="/history" className="hover:text-white transition-colors whitespace-nowrap">
              History
            </Link>
            <Link to="/privacy" className="hover:text-white transition-colors whitespace-nowrap">
              Privacy
            </Link>
            <Link to="/terms" className="hover:text-white transition-colors whitespace-nowrap">
              Terms
            </Link>
            {isAdmin && (
              <Link to="/admin" className="hover:text-rose-400 transition-colors whitespace-nowrap inline-flex items-center gap-1">
                <Shield className="w-3.5 h-3.5" />
                Admin
              </Link>
            )}
          </div>
        </div>
      </footer>

      {/* PlayZ TV Docked Mobile Bottom Bar (hidden on mobile player routes for full PlayZ layout) */}
      {!isPlayerRoute && (
        <nav
          aria-label="Mobile Navigation"
          className="md:hidden fixed bottom-0 left-0 right-0 z-40 pb-safe bg-[#0d1017]/95 backdrop-blur-xl border-t border-[#1f2636] grid grid-cols-4"
        >
        <NavLink to="/" end className={mobileTabClass}>
          <Home className="w-5 h-5" />
          <span>Live TV</span>
        </NavLink>
        <NavLink to="/sports" className={mobileTabClass}>
          <Trophy className="w-5 h-5" />
          <span>Events</span>
        </NavLink>
        <NavLink to="/favorites" className={mobileTabClass}>
          <Star className="w-5 h-5" />
          <span>Favorites</span>
        </NavLink>
        <NavLink to={isAdmin ? '/admin' : '/download'} className={mobileTabClass}>
          {isAdmin ? <Shield className="w-5 h-5" /> : <Download className="w-5 h-5" />}
          <span>{isAdmin ? 'Admin' : 'App'}</span>
        </NavLink>
      </nav>
      )}

      <AppUpdateToast />
      <OfflineIndicator />
      {!isPlayerRoute && <SupportChatWidget />}
    </div>
  );
};
