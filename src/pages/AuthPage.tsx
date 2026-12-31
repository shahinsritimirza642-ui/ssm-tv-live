import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, CheckCircle2, KeyRound, LogOut, MailCheck, RefreshCw, Shield } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCatalog } from '../context/CatalogContext';
import { BrandLogo } from '../components/BrandLogo';

type Mode = 'login' | 'register' | 'forgot';

function mapAuthError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('auth/operation-not-allowed')) {
    return 'Email/Password sign-in is not yet enabled in the Firebase Console. Use "Continue with Google" right now, or enable Email/Password under Firebase Console → Authentication → Sign-in method.';
  }
  if (raw.includes('auth/invalid-credential') || raw.includes('auth/wrong-password')) {
    return 'Invalid email address or password.';
  }
  if (raw.includes('auth/email-already-in-use')) {
    return 'An account with this email already exists. Try signing in instead.';
  }
  if (raw.includes('auth/weak-password')) {
    return 'Password should be at least 6 characters long.';
  }
  if (raw.includes('auth/popup-closed-by-user')) {
    return 'Sign-in popup was closed before finishing.';
  }
  return raw.replace(/^Firebase:\s*/i, '');
}

export const AuthPage: React.FC = () => {
  const {
    user,
    profile,
    isAdmin,
    signInWithGoogle,
    loginWithEmail,
    registerWithEmail,
    sendVerification,
    resetPassword,
    changePassword,
    updateDisplayName,
    refreshAuthRole,
    logout,
  } = useAuth();
  const { appSettings } = useCatalog();
  const navigate = useNavigate();

  const [mode, setMode] = useState<Mode>('login');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [profileName, setProfileName] = useState(profile?.displayName || user?.displayName || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleGoogle = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await signInWithGoogle();
      navigate('/');
    } catch (err) {
      setError(mapAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (mode === 'login') {
        await loginWithEmail(email, password);
        navigate('/');
      } else if (mode === 'register') {
        await registerWithEmail(displayName, email, password);
        setNotice('Account created! Please check your inbox to verify your email address.');
      } else {
        await resetPassword(email);
        setNotice('Password reset email sent. Check your inbox.');
      }
    } catch (err) {
      setError(mapAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  // Logged-in account management view
  if (user) {
    const isPasswordProvider = user.providerData.some((p) => p.providerId === 'password');
    return (
      <div className="max-w-2xl mx-auto px-4 sm:px-6 py-10 space-y-6">
        <div className="bg-[#081022] border border-[#162344] rounded-2xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#14203d] pb-5">
            <div>
              <h1 className="font-display text-2xl font-bold text-white">Account Profile</h1>
              <p className="text-sm text-slate-400 mt-1">
                {user.email} · {isAdmin ? 'Administrator' : 'Viewer'} ·{' '}
                {user.emailVerified ? 'Verified' : 'Unverified Email'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {isAdmin && (
                <button
                  onClick={() => navigate('/admin')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#040711] font-semibold text-xs cursor-pointer"
                >
                  <Shield className="w-3.5 h-3.5" />
                  Admin Panel
                </button>
              )}
              <button
                onClick={() => void logout().then(() => navigate('/'))}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0d1730] border border-[#1a2b52] hover:border-rose-500/40 text-slate-200 text-xs font-medium cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          </div>

          {!user.emailVerified && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-amber-200">
                Your email address is not verified yet. Verify your email to keep your account secure.
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => {
                    setError(null);
                    setNotice(null);
                    void sendVerification()
                      .then(() => setNotice('Verification email sent.'))
                      .catch((err) => setError(mapAuthError(err)));
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-400 text-[#040711] font-semibold text-xs cursor-pointer"
                >
                  <MailCheck className="w-3.5 h-3.5" />
                  Send Link
                </button>
                <button
                  onClick={() => void refreshAuthRole()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-500/30 text-amber-200 text-xs cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Refresh
                </button>
              </div>
            </div>
          )}

          {/* Update display name */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setError(null);
              setNotice(null);
              void updateDisplayName(profileName)
                .then(() => setNotice('Profile name updated.'))
                .catch((err) => setError(mapAuthError(err)));
            }}
            className="space-y-3"
          >
            <label className="block text-xs font-medium text-slate-300">Display Name</label>
            <div className="flex gap-3">
              <input
                type="text"
                maxLength={120}
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                className="flex-1 px-3.5 py-2.5 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white focus:border-cyan-500 focus:outline-none"
              />
              <button
                type="submit"
                className="px-4 py-2.5 rounded-lg bg-[#102042] hover:bg-[#173063] text-cyan-200 font-medium text-xs cursor-pointer"
              >
                Save Name
              </button>
            </div>
          </form>

          {/* Change password (email/password provider) */}
          {isPasswordProvider && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setError(null);
                setNotice(null);
                void changePassword(currentPassword, newPassword)
                  .then(() => {
                    setNotice('Password changed successfully.');
                    setCurrentPassword('');
                    setNewPassword('');
                  })
                  .catch((err) => setError(mapAuthError(err)));
              }}
              className="space-y-3 pt-4 border-t border-[#14203d]"
            >
              <h2 className="font-display font-semibold text-white text-sm flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-cyan-400" />
                Change Password
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Current password"
                  className="px-3.5 py-2.5 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white focus:border-cyan-500 focus:outline-none"
                />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="New password (min 6 chars)"
                  className="px-3.5 py-2.5 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white focus:border-cyan-500 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#040711] font-semibold text-xs cursor-pointer"
              >
                Update Password
              </button>
            </form>
          )}

          {notice && (
            <div className="flex items-start gap-2 text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-lg p-3">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{notice}</span>
            </div>
          )}
          {error && (
            <div className="flex items-start gap-2 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg p-3">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[75vh] flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md bg-[#081022] border border-[#162344] rounded-2xl p-6 sm:p-8 space-y-6">
        <div className="text-center space-y-2">
          <div className="flex justify-center">
            <BrandLogo logoUrl={appSettings.appLogoUrl} name={appSettings.appName} size="lg" showWordmark={false} />
          </div>
          <h1 className="font-display text-2xl font-bold text-white">
            {mode === 'login' ? `Sign in to ${appSettings.appName}` : mode === 'register' ? 'Create Account' : 'Reset Password'}
          </h1>
          <p className="text-xs text-slate-400">
            Save favorites, track watch history, and report broken streams.
          </p>
        </div>

        {/* Google Auth (Enabled by default in Firebase) */}
        <button
          onClick={() => void handleGoogle()}
          disabled={busy}
          className="w-full py-2.5 px-4 rounded-lg bg-white hover:bg-slate-100 text-slate-900 font-semibold text-sm transition-colors flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-60"
        >
          <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8Z" />
            <path fill="#34A853" d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.9-3c-1.1.7-2.4 1.1-4 1.1-3.1 0-5.7-2.1-6.6-4.9H1.4v3.1A12 12 0 0 0 12 24Z" />
            <path fill="#FBBC05" d="M5.4 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.4a12 12 0 0 0 0 10.8l4-3.1Z" />
            <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A11.9 11.9 0 0 0 12 0 12 12 0 0 0 1.4 6.6l4 3.1c.9-2.8 3.5-4.9 6.6-4.9Z" />
          </svg>
          Continue with Google
        </button>

        <div className="relative flex items-center justify-center">
          <div className="w-full border-t border-[#162344]" />
          <span className="bg-[#081022] px-3 text-[11px] text-slate-500 whitespace-nowrap">or email</span>
          <div className="w-full border-t border-[#162344]" />
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          {mode === 'register' && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Full Name</label>
              <input
                type="text"
                required
                maxLength={120}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Your name"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white focus:border-cyan-500 focus:outline-none"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Email Address</label>
            <input
              type="email"
              required
              maxLength={254}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white focus:border-cyan-500 focus:outline-none"
            />
          </div>

          {mode !== 'forgot' && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Password</label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#040711] border border-[#1a2b52] text-sm text-white focus:border-cyan-500 focus:outline-none"
              />
            </div>
          )}

          {notice && (
            <div className="flex items-start gap-2 text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-lg p-3">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{notice}</span>
            </div>
          )}
          {error && (
            <div className="flex items-start gap-2 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg p-3">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-[#040711] font-semibold text-sm transition-colors cursor-pointer"
          >
            {busy
              ? 'Please wait...'
              : mode === 'login'
                ? 'Sign In'
                : mode === 'register'
                  ? 'Create Account'
                  : 'Send Reset Link'}
          </button>
        </form>

        <div className="flex items-center justify-between text-xs text-slate-400 pt-1">
          {mode === 'login' ? (
            <>
              <button onClick={() => setMode('forgot')} className="hover:text-cyan-300 cursor-pointer">
                Forgot password?
              </button>
              <button onClick={() => setMode('register')} className="text-cyan-400 hover:text-cyan-300 cursor-pointer">
                Create account
              </button>
            </>
          ) : (
            <button onClick={() => setMode('login')} className="text-cyan-400 hover:text-cyan-300 mx-auto cursor-pointer">
              Back to Sign In
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
