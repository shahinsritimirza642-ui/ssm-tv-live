import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

export type PreferredQuality = 'auto' | '360' | '480' | '720' | '1080';
export type StartupRegion = 'all' | 'bangladesh' | 'india' | 'pakistan' | 'international';
export type CardDensity = 'standard' | 'large';

export interface ViewerSettings {
  preferredQuality: PreferredQuality;
  tvMode: boolean;
  cardDensity: CardDensity;
  dataSaver: boolean;
  autoAiFix: boolean;
  defaultRegion: StartupRegion;
}

const VIEWER_SETTINGS_KEY = 'ssm_tv_viewer_settings_v1';
const PLAYER_QUALITY_KEY = 'ssm_tv_preferred_quality';

const DEFAULT_VIEWER_SETTINGS: ViewerSettings = {
  preferredQuality: 'auto',
  tvMode: false,
  cardDensity: 'standard',
  dataSaver: false,
  autoAiFix: true,
  defaultRegion: 'all',
};

function readStoredSettings(): ViewerSettings {
  try {
    const raw = window.localStorage.getItem(VIEWER_SETTINGS_KEY);
    if (!raw) return DEFAULT_VIEWER_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<ViewerSettings>;
    const validQ: PreferredQuality[] = ['auto', '360', '480', '720', '1080'];
    const validRegions: StartupRegion[] = ['all', 'bangladesh', 'india', 'pakistan', 'international'];
    return {
      preferredQuality: validQ.includes(parsed.preferredQuality as PreferredQuality)
        ? (parsed.preferredQuality as PreferredQuality)
        : 'auto',
      tvMode: Boolean(parsed.tvMode),
      cardDensity: parsed.cardDensity === 'large' ? 'large' : 'standard',
      dataSaver: Boolean(parsed.dataSaver),
      autoAiFix: parsed.autoAiFix !== false,
      defaultRegion: validRegions.includes(parsed.defaultRegion as StartupRegion)
        ? (parsed.defaultRegion as StartupRegion)
        : 'all',
    };
  } catch {
    return DEFAULT_VIEWER_SETTINGS;
  }
}

interface ViewerSettingsContextValue {
  settings: ViewerSettings;
  updateSettings: (patch: Partial<ViewerSettings>) => void;
  resetSettings: () => void;
}

const ViewerSettingsContext = createContext<ViewerSettingsContextValue | null>(null);

export const ViewerSettingsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [settings, setSettings] = useState<ViewerSettings>(() => readStoredSettings());

  // Apply TV mode attribute cleanly to root HTML so CSS scales typography & focus rings everywhere
  useEffect(() => {
    try {
      document.documentElement.dataset.tvMode = settings.tvMode ? '1' : '0';
      document.documentElement.dataset.cardDensity = settings.cardDensity;
    } catch {
      // ignore DOM errors
    }
  }, [settings.tvMode, settings.cardDensity]);

  const updateSettings = useCallback((patch: Partial<ViewerSettings>) => {
    setSettings((prev) => {
      const next: ViewerSettings = { ...prev, ...patch };
      // Data Saver forces fast 360p quality automatically when enabled
      if (patch.dataSaver === true) {
        next.preferredQuality = '360';
      } else if (patch.preferredQuality && patch.preferredQuality !== '360' && prev.dataSaver) {
        next.dataSaver = false;
      }

      try {
        window.localStorage.setItem(VIEWER_SETTINGS_KEY, JSON.stringify(next));
        // Keep VideoPlayer's quality key perfectly synchronized
        window.localStorage.setItem(PLAYER_QUALITY_KEY, next.preferredQuality);
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  }, []);

  const resetSettings = useCallback(() => {
    setSettings(DEFAULT_VIEWER_SETTINGS);
    try {
      window.localStorage.setItem(VIEWER_SETTINGS_KEY, JSON.stringify(DEFAULT_VIEWER_SETTINGS));
      window.localStorage.setItem(PLAYER_QUALITY_KEY, 'auto');
    } catch {
      // ignore storage quota errors
    }
  }, []);

  return (
    <ViewerSettingsContext.Provider value={{ settings, updateSettings, resetSettings }}>
      {children}
    </ViewerSettingsContext.Provider>
  );
};

export function useViewerSettings(): ViewerSettingsContextValue {
  const ctx = useContext(ViewerSettingsContext);
  if (!ctx) {
    throw new Error('useViewerSettings must be used inside ViewerSettingsProvider');
  }
  return ctx;
}
