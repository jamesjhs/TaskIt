import type { Request } from 'express';
import { BASE_URL } from './config';
import { getBrand } from './branding';

export const TURNSTILE_PROFILES = {
  taskit: { id: 1, siteKey: '0x4AAAAAADHG9MF8L5deVmZ2' },
  taskwhack: { id: 2, siteKey: '0x4AAAAAAGcjuEvTtnGDl2RX' },
} as const;

export function turnstileProfileId(req: Request): number {
  return TURNSTILE_PROFILES[getBrand(req).id].id;
}

// Use Host, as branding does, rather than trusting Origin/X-Forwarded-Host.
// Require an exact frontend hostname as well as the correct widget secret.
export function expectedTurnstileHostname(req: Request): string | null {
  const host = (req.get('host') || '').toLowerCase();
  const hostname = /^\[::1\](?::\d+)?$/.test(host) ? '::1'
    : /^([a-z0-9.-]+)(?::\d+)?$/.exec(host)?.[1];
  if (!hostname) return null;
  const allowed = getBrand(req).id === 'taskwhack'
    ? new Set(['taskwhack.com', 'www.taskwhack.com'])
    : new Set(['taskit.jahosi.co.uk']);
  if (BASE_URL && getBrand(req).id === 'taskit') {
    const configured = new URL(BASE_URL).hostname.replace(/^\[|\]$/g, '');
    if (!['localhost', '127.0.0.1', '::1', 'taskwhack.com', 'www.taskwhack.com'].includes(configured)) allowed.add(configured);
  }
  if (process.env.NODE_ENV !== 'production' && getBrand(req).id === 'taskit') {
    ['localhost', '127.0.0.1', '::1'].forEach(value => allowed.add(value));
  }
  return allowed.has(hostname) ? hostname : null;
}
