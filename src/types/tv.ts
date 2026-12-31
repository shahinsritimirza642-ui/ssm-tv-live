export type StreamProtocol = 'HLS' | 'MP4' | 'DASH';
export type ChannelStreamFormat = StreamProtocol | 'NONE';
export type ChannelStatus = 'online' | 'offline' | 'no_stream' | 'drm_protected' | 'error' | 'checking';
export type ServerStatus = 'online' | 'offline' | 'no_stream' | 'drm_protected' | 'error' | 'unchecked' | 'expired';
export type ReportReason = 'offline' | 'buffering' | 'wrong_channel' | 'broken_audio' | 'expired_url' | 'other';
export type ReportStatus = 'open' | 'reviewing' | 'resolved' | 'dismissed';
export type ThemeAccent = 'cyan' | 'blue' | 'sky';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoUrl?: string;
  role: 'user' | 'admin';
  status: 'active' | 'suspended';
  emailVerified?: boolean;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface AdminRecord {
  uid: string;
  email: string;
  displayName: string;
  level: 'super_admin' | 'admin';
  createdBy?: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface Country {
  id: string;
  name: string;
  code: string;
  region?: string;
  sortOrder: number;
  isActive: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description?: string;
  sortOrder: number;
  isActive: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Channel {
  id: string;
  name: string;
  logoUrl?: string;
  countryId: string;
  countryName: string;
  countryCode?: string;
  language: string;
  categoryId: string;
  categoryName: string;
  broadcaster: string;
  description: string;
  officialWebsiteUrl: string;
  streamFormat: ChannelStreamFormat;
  status: ChannelStatus;
  isActive: boolean;
  isFeatured?: boolean;
  sortOrder?: number;
  activeServerCount?: number;
  candidateStreamCount?: number;
  lastCheckedAt?: string;
  lastError?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StreamServer {
  id: string;
  channelId: string;
  serverSlot: number; // 1..5
  serverName: string;
  streamUrl: string;
  protocol: StreamProtocol;
  quality: string;
  priority: number;
  isActive: boolean;
  corsAllowed?: boolean;
  userAgent?: string;
  referer?: string;
  customHeaders?: string;
  lastStatus: ServerStatus;
  lastHttpCode?: number;
  lastLatencyMs?: number;
  lastError?: string;
  lastCheckedAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Favorite {
  id: string;
  userId: string;
  channelId: string;
  channelName: string;
  countryName?: string;
  categoryName?: string;
  logoUrl?: string;
  createdAt?: unknown;
}

export interface WatchHistory {
  id: string;
  userId: string;
  channelId: string;
  channelName: string;
  countryName?: string;
  categoryName?: string;
  logoUrl?: string;
  lastServerSlot?: number;
  watchedAt?: unknown;
  updatedAt?: unknown;
}

export interface StreamReport {
  id: string;
  channelId: string;
  channelName: string;
  serverSlot?: number;
  reason: ReportReason;
  details: string;
  reporterId: string;
  status: ReportStatus;
  adminNote?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AppSettings {
  appName: string;
  appLogoUrl?: string;
  splashEnabled: boolean;
  themeAccent: ThemeAccent;
  defaultCountryId: string;
  defaultCategoryId: string;
  autoplayEnabled: boolean;
  autoFailoverEnabled: boolean;
  mutedStart: boolean;
  contactEmail?: string;
  contactUrl?: string;
  apkDownloadUrl?: string;
  privacyPolicy?: string;
  termsAndConditions?: string;
  appVersion: string;
  directorySeeded?: boolean;
  updatedAt?: unknown;
}

export interface StreamValidationResponse {
  valid: boolean;
  status: 'online' | 'offline' | 'drm_protected' | 'error' | 'expired' | 'no_stream';
  reasonCode?: 'online' | 'offline' | 'http_403' | 'http_404' | 'http_429' | 'expired' | 'auth_required' | 'drm_protected' | 'unsupported_format' | 'timeout' | 'no_stream' | 'error';
  detectedProtocol: 'HLS' | 'MP4' | 'DASH' | 'UNKNOWN';
  httpStatus: number | null;
  contentType: string;
  corsAllowed?: boolean;
  latencyMs: number;
  isLiveHint: boolean;
  drmDetected: boolean;
  qualityVariants: string[];
  finalUrl: string;
  message: string;
  checkedAt: string;
}

export interface DiscoveredStreamCandidate {
  url: string;
  protocol: StreamProtocol;
  quality: string;
  title?: string;
  userAgent?: string;
  referer?: string;
  labels?: string[];
}

export interface DiscoveredChannel {
  id: string;
  tvgId: string;
  name: string;
  broadcaster: string;
  countryCode: string;
  countryName: string;
  categoryRaw: string;
  sportType?: string;
  language: string;
  logoUrl: string;
  officialWebsiteUrl: string;
  streamUrl: string;
  protocol: ChannelStreamFormat;
  quality: string;
  userAgent: string;
  referer: string;
  candidateStreamCount?: number;
  streams?: DiscoveredStreamCandidate[];
  source: 'iptv-org-metadata' | 'iptv-org-streams' | 'iptv-org-playlist' | 'm3u-import';
  authorizationStatus: 'unverified_public' | 'website_only';
}

export interface ParsedM3UEntry {
  tvgId: string;
  name: string;
  cleanName: string;
  logoUrl: string;
  groupTitle: string;
  quality: string;
  streamUrl: string;
  protocol: StreamProtocol;
  userAgent: string;
  referer: string;
}

export const BOOTSTRAPPED_ADMIN_EMAIL = 'shahinsmritemirza642@gmail.com';
export const DEFAULT_APP_LOGO = '/src/assets/images/ssm_tv_logo_1798400368449.jpg';
export const HERO_BANNER_IMAGE = '/src/assets/images/ssm_hero_broadcast_1798400369343.jpg';
export const PLAYER_STANDBY_IMAGE = '/src/assets/images/ssm_player_standby_1798400369135.jpg';
