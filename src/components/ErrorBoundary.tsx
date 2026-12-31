import React from 'react';
import { AlertTriangle, Home, RefreshCw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    const raw = (error?.message || '').toLowerCase();
    const isNetwork = raw.includes('failed to fetch') || raw.includes('network') || raw.includes('chunk');
    const message = isNetwork
      ? 'A page update or connection hiccup interrupted loading. Reloading will bring you right back.'
      : 'An unexpected hiccup occurred while displaying this page. Your saved favorites and settings are safe.';
    return { hasError: true, message };
  }

  componentDidCatch(error: Error) {
    console.error('SSM TV ErrorBoundary caught:', error?.name || 'Error');
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#040711] text-slate-100 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#081022] border border-[#172546] rounded-2xl p-6 text-center shadow-2xl">
            <div className="w-12 h-12 mx-auto mb-4 rounded-xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center text-rose-400">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h1 className="text-xl font-semibold font-display mb-2">Something went wrong</h1>
            <p className="text-sm text-slate-400 mb-6 break-words">{this.state.message}</p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                onClick={() => {
                  this.setState({ hasError: false, message: '' });
                  window.location.reload();
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#040711] font-semibold text-sm transition-colors cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                Reload Page
              </button>
              <button
                onClick={() => {
                  this.setState({ hasError: false, message: '' });
                  window.location.href = '/';
                }}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#0d1832] hover:bg-[#132346] border border-[#1f3461] text-slate-100 font-medium text-sm transition-colors cursor-pointer"
              >
                <Home className="w-4 h-4" />
                Go Home
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
