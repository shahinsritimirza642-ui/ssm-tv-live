import type { StreamProtocol, StreamValidationResponse } from '../types/tv';

export function isValidHttpUrl(value: string): boolean {
  if (!value) return true;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function slugifyId(input: string, maxLen = 64): string {
  const cleaned = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen);
  return cleaned || `item-${Date.now()}`;
}

export function sanitizeUrlForHref(url?: string): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export async function validateStreamViaServer(params: {
  url: string;
  protocol?: StreamProtocol;
  userAgent?: string;
  referer?: string;
  customHeaders?: string;
}): Promise<StreamValidationResponse> {
  const res = await fetch('/api/validate-stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url: params.url.trim(),
      protocol: params.protocol || 'HLS',
      userAgent: params.userAgent || '',
      referer: params.referer || '',
      customHeaders: params.customHeaders || '',
    }),
  });

  if (!res.ok) {
    let message = `Validator server returned HTTP ${res.status}.`;
    try {
      const data = (await res.json()) as { message?: string };
      if (data.message) message = data.message;
    } catch {
      // keep default message
    }
    return {
      valid: false,
      status: 'error',
      detectedProtocol: 'UNKNOWN',
      httpStatus: res.status,
      contentType: '',
      latencyMs: 0,
      isLiveHint: false,
      drmDetected: false,
      qualityVariants: [],
      finalUrl: params.url,
      message,
      checkedAt: new Date().toISOString(),
    };
  }

  return (await res.json()) as StreamValidationResponse;
}

export function formatStatusLabel(status: string): string {
  switch (status) {
    case 'online':
      return 'Online & Verified';
    case 'offline':
      return 'Offline';
    case 'drm_protected':
      return 'Authorization Required';
    case 'expired':
      return 'Offline';
    case 'checking':
    case 'unchecked':
      return 'Pending Verification';
    case 'error':
      return 'Offline';
    case 'no_stream':
    default:
      return 'Website Only';
  }
}

export function getChannelMonogram(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  return words
    .slice(0, 3)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}
