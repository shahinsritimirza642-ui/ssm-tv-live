import { Suspense, lazy, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PublicLayout } from './components/PublicLayout';
import { SplashScreen } from './components/SplashScreen';
import { AuthProvider } from './context/AuthContext';
import { CatalogProvider, useCatalog } from './context/CatalogContext';
import { ViewerSettingsProvider } from './context/ViewerSettingsContext';
import { HomePage } from './pages/HomePage';

// Lazy-load secondary and heavy routes (video player, QR generator, admin suite) so initial load stays fast
const SportsPage = lazy(() => import('./pages/SportsPage').then((m) => ({ default: m.SportsPage })));
const ChannelPlayerPage = lazy(() => import('./pages/ChannelPlayerPage').then((m) => ({ default: m.ChannelPlayerPage })));
const LiveMatchAutoPlayPage = lazy(() => import('./pages/LiveMatchAutoPlayPage').then((m) => ({ default: m.LiveMatchAutoPlayPage })));
const FavoritesPage = lazy(() => import('./pages/FavoritesPage').then((m) => ({ default: m.FavoritesPage })));
const HistoryPage = lazy(() => import('./pages/HistoryPage').then((m) => ({ default: m.HistoryPage })));
const AndroidAppPage = lazy(() => import('./pages/AndroidAppPage').then((m) => ({ default: m.AndroidAppPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const LegalPage = lazy(() => import('./pages/LegalPage').then((m) => ({ default: m.LegalPage })));
const AuthPage = lazy(() => import('./pages/AuthPage').then((m) => ({ default: m.AuthPage })));
const AdminLayout = lazy(() => import('./pages/admin/AdminLayout').then((m) => ({ default: m.AdminLayout })));
const AdminDashboard = lazy(() => import('./pages/admin/AdminDashboard').then((m) => ({ default: m.AdminDashboard })));
const AdminChannels = lazy(() => import('./pages/admin/AdminChannels').then((m) => ({ default: m.AdminChannels })));
const AdminCountries = lazy(() => import('./pages/admin/AdminCountries').then((m) => ({ default: m.AdminCountries })));
const AdminCategories = lazy(() => import('./pages/admin/AdminCategories').then((m) => ({ default: m.AdminCategories })));
const AdminUsers = lazy(() => import('./pages/admin/AdminUsers').then((m) => ({ default: m.AdminUsers })));
const AdminReports = lazy(() => import('./pages/admin/AdminReports').then((m) => ({ default: m.AdminReports })));
const AdminSettings = lazy(() => import('./pages/admin/AdminSettings').then((m) => ({ default: m.AdminSettings })));
const AdminImport = lazy(() => import('./pages/admin/AdminImport').then((m) => ({ default: m.AdminImport })));
const AdminBackup = lazy(() => import('./pages/admin/AdminBackup').then((m) => ({ default: m.AdminBackup })));
const AdminAssistant = lazy(() => import('./pages/admin/AdminAssistant').then((m) => ({ default: m.AdminAssistant })));

function RouteLoader() {
  return (
    <div className="min-h-[50vh] flex items-center justify-center p-8 text-slate-400">
      <div className="inline-flex items-center gap-2.5 text-sm font-medium">
        <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
        Loading…
      </div>
    </div>
  );
}

function AppRoutes() {
  const { appSettings } = useCatalog();
  const [showSplash, setShowSplash] = useState(() => {
    try {
      return sessionStorage.getItem('ssm_tv_splash_done') !== '1';
    } catch {
      return true;
    }
  });

  const handleSplashFinish = () => {
    setShowSplash(false);
    try {
      sessionStorage.setItem('ssm_tv_splash_done', '1');
    } catch {
      // ignore storage errors
    }
  };

  return (
    <>
      {showSplash && appSettings.splashEnabled && (
        <SplashScreen
          appName={appSettings.appName}
          logoUrl={appSettings.appLogoUrl}
          onFinish={handleSplashFinish}
        />
      )}

      <Suspense fallback={<div className="min-h-screen bg-[#090b10]"><RouteLoader /></div>}>
        <Routes>
          {/* Public Routes */}
          <Route path="/" element={<PublicLayout><HomePage /></PublicLayout>} />
          <Route path="/sports" element={<PublicLayout><SportsPage /></PublicLayout>} />
          <Route path="/channel/:id" element={<PublicLayout><ChannelPlayerPage /></PublicLayout>} />
          <Route path="/live-match" element={<PublicLayout><LiveMatchAutoPlayPage /></PublicLayout>} />
          <Route path="/favorites" element={<PublicLayout><FavoritesPage /></PublicLayout>} />
          <Route path="/history" element={<PublicLayout><HistoryPage /></PublicLayout>} />
          <Route path="/download" element={<PublicLayout><AndroidAppPage /></PublicLayout>} />
          <Route path="/invite" element={<PublicLayout><AndroidAppPage /></PublicLayout>} />
          <Route path="/android" element={<PublicLayout><AndroidAppPage /></PublicLayout>} />
          <Route path="/settings" element={<PublicLayout><SettingsPage /></PublicLayout>} />
          <Route path="/privacy" element={<PublicLayout><LegalPage mode="privacy" /></PublicLayout>} />
          <Route path="/terms" element={<PublicLayout><LegalPage mode="terms" /></PublicLayout>} />
          <Route path="/login" element={<PublicLayout><AuthPage /></PublicLayout>} />
          <Route path="/account" element={<PublicLayout><AuthPage /></PublicLayout>} />

          {/* Protected Admin Routes */}
          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<AdminDashboard />} />
            <Route path="assistant" element={<AdminAssistant />} />
            <Route path="channels" element={<AdminChannels />} />
            <Route path="import" element={<AdminImport />} />
            <Route path="countries" element={<AdminCountries />} />
            <Route path="categories" element={<AdminCategories />} />
            <Route path="users" element={<AdminUsers />} />
            <Route path="reports" element={<AdminReports />} />
            <Route path="backup" element={<AdminBackup />} />
            <Route path="settings" element={<AdminSettings />} />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <AuthProvider>
          <ViewerSettingsProvider>
            <CatalogProvider>
              <AppRoutes />
            </CatalogProvider>
          </ViewerSettingsProvider>
        </AuthProvider>
      </BrowserRouter>
    </ErrorBoundary>
  );
}
