const LAST_LIST_URL_KEY = 'ssm_tv_last_list_url_v1';
const SCROLL_PREFIX = 'ssm_tv_scroll_v1:';

export function saveListScrollAndUrl(urlWithSearch?: string) {
  try {
    const target =
      urlWithSearch || `${window.location.pathname}${window.location.search}`;
    if (target.startsWith('/channel/')) return;
    sessionStorage.setItem(LAST_LIST_URL_KEY, target);
    sessionStorage.setItem(`${SCROLL_PREFIX}${target}`, String(Math.round(window.scrollY)));
  } catch {
    // ignore storage errors
  }
}

export function getLastListUrl(): string | null {
  try {
    const saved = sessionStorage.getItem(LAST_LIST_URL_KEY);
    if (saved && saved.startsWith('/') && !saved.startsWith('/channel/')) {
      return saved;
    }
    return null;
  } catch {
    return null;
  }
}

export function consumeSavedScroll(urlWithSearch?: string): number | null {
  try {
    const target =
      urlWithSearch || `${window.location.pathname}${window.location.search}`;
    const raw = sessionStorage.getItem(`${SCROLL_PREFIX}${target}`);
    if (raw === null) return null;
    sessionStorage.removeItem(`${SCROLL_PREFIX}${target}`);
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function formatReturnLabel(url: string | null): string {
  if (!url) return 'Back';
  if (url.startsWith('/sports')) return 'Back to Sports';
  if (url.startsWith('/favorites')) return 'Back to Favorites';
  if (url.startsWith('/history')) return 'Back to History';
  try {
    const u = new URL(url, 'https://ssm.local');
    const tab = u.searchParams.get('tab');
    if (tab === 'live') return 'Back to Live Matches';
    const cat = u.searchParams.get('cat') || u.searchParams.get('category');
    if (cat && cat !== 'all') {
      const label = cat.replace(/-/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
      return `Back to ${label}`;
    }
    const country = u.searchParams.get('country');
    if (country && country !== 'all') {
      const label = country.replace(/-/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
      return `Back to ${label}`;
    }
    if (u.searchParams.get('live') === '1') return 'Back to Live';
    return 'Back to Channels';
  } catch {
    return 'Back';
  }
}
