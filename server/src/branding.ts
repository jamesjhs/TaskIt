import type { Request } from 'express';
import { BASE_URL } from './config';

export interface BrandProfile {
  id: 'taskit' | 'taskwhack';
  name: string;
  tagline: string;
  description: string;
  baseUrl: string;
  canonicalUrl: string;
  homepage: 'placeholder' | 'marketing';
}

const TASKWHACK_HOSTS = new Set(['taskwhack.com', 'www.taskwhack.com']);
const configuredHost = BASE_URL ? new URL(BASE_URL).hostname : '';
export const TASKIT_BRAND: BrandProfile = {
  id: 'taskit', name: 'TaskIt!', homepage: 'placeholder',
  tagline: 'Your account and tasks',
  description: 'TaskIt! is still available. Sign in to your account or discover TaskWhack!.',
  baseUrl: BASE_URL && !TASKWHACK_HOSTS.has(configuredHost) ? BASE_URL : 'https://taskit.jahosi.co.uk',
  canonicalUrl: BASE_URL && !TASKWHACK_HOSTS.has(configuredHost) ? new URL(BASE_URL).origin : 'https://taskit.jahosi.co.uk',
};
export const TASKWHACK_BRAND: BrandProfile = {
  id: 'taskwhack', name: 'TaskWhack!', homepage: 'marketing',
  tagline: 'Get things done. Level up together.',
  description: 'Turn everyday tasks into progress with TaskWhack!, a free task manager with shared groups, recurring tasks, XP, achievements and friends leaderboards. Install as a PWA.',
  baseUrl: 'https://taskwhack.com', canonicalUrl: 'https://www.taskwhack.com',
};

// Only return configured origins. Never construct emailed URLs from arbitrary
// Host, Origin or X-Forwarded-Host values, even behind a trusted proxy.
export function brandForOrigin(origin: string | null | undefined): BrandProfile {
  if (origin === 'https://www.taskwhack.com') {
    return { ...TASKWHACK_BRAND, baseUrl: origin };
  }
  if (origin === TASKWHACK_BRAND.baseUrl) return TASKWHACK_BRAND;
  return TASKIT_BRAND;
}

export function getBrand(req: Request): BrandProfile {
  const host = (req.get('host') || '').toLowerCase().replace(/:\d+$/, '');
  if (TASKWHACK_HOSTS.has(host)) return brandForOrigin(`https://${host}`);
  return TASKIT_BRAND;
}

export function getBaseUrl(req: Request): string | null {
  const host = (req.get('host') || '').toLowerCase();
  if (getBrand(req).id === 'taskwhack') return getBrand(req).baseUrl;
  if (BASE_URL) return TASKIT_BRAND.baseUrl;
  if (process.env.NODE_ENV !== 'production') {
    // Restrict the development fallback to loopback hosts and valid ports.
    if (/^(localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/.test(host)) {
      const url = new URL(`http://${host}`);
      return url.origin;
    }
  }
  return null;
}
