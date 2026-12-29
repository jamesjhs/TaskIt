import { getBrand } from './branding';
import { renderBrandAsset, renderApplication } from './brand-assets';
import express, { Request, Response, NextFunction } from 'express';
import helmet from 'helmet';
import fs from 'fs';
import path from 'path';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import db from './db'; // initialize database
import { APP_VERSION, CORS_ORIGIN, JWT_SECRET, PORT, TRUST_PROXY } from './config';
import { routeParam } from './http';
import { authMiddleware, verifyAuthToken } from './middleware/auth';
import { assetAuth, assetToken, createAssetSession, clearAssetSession } from './middleware/asset-auth';
import { reconfigureWebpush } from './webpush-config';
import { startScheduler } from './services/scheduler';

import authRoutes from './routes/auth';
import groupRoutes from './routes/groups';
import taskRoutes from './routes/tasks';
import taskTypeRoutes from './routes/taskTypes';
import adminRoutes from './routes/admin';
import userRoutes from './routes/users';
import gamificationRoutes from './routes/gamification';
import friendRoutes from './routes/friends';
import pushRoutes from './routes/push';
import promoteRoutes from './routes/promote';
import alexaRoutes from './routes/alexa';
import { ExpressAdapter } from 'ask-sdk-express-adapter';
import { alexaConfig, alexaConfigured } from './services/alexa-account-linking';
import { createAlexaSkill } from './services/alexa-skill';

const app = express();

// Initialise VAPID details for web-push from the database.
// If keys are missing, push notifications are silently disabled (the /api/push/vapid-public-key
// endpoint returns 503 and the frontend falls back to the tab-open Notification API).
reconfigureWebpush();

// Trust proxy configuration is environment-driven so production deployments
// must explicitly match their reverse-proxy/CDN topology.
app.set('trust proxy', TRUST_PROXY);

// Rate limiting
const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
});

// Dedicated limiter for static file requests.
// Static assets (CSS, JS, images) are requested in bursts at page load time.
// Using a generous limit separate from the API limiter prevents CSS/JS from
// being rate-limited when many assets load at once, or when a reverse proxy
// presents all upstream clients under the same IP.
const staticLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 2000,
  standardHeaders: true,
  legacyHeaders: false,
});

const authReadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
});

const authLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const ip = ipKeyGenerator(req.ip ?? req.socket?.remoteAddress ?? '0.0.0.0');
    return email ? `login:${email}:${ip}` : `login:${ip}`;
  },
});

const authOtpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
});

const authEmailLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const ip = ipKeyGenerator(req.ip ?? req.socket?.remoteAddress ?? '0.0.0.0');
    return email ? `auth-email:${email}:${ip}` : `auth-email:${ip}`;
  },
});

// Per-user rate limiter for authenticated API routes.
// Keyed by the JWT user ID so each logged-in user has their own quota.
// Falls back to IP for unauthenticated requests.
const authenticatedLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 2000,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      try {
        const payload = jwt.verify(authHeader.slice(7), JWT_SECRET, { algorithms: ['HS256'] }) as { id: string };
        return `user:${payload.id}`;
      } catch {
        // invalid/expired token – fall through to IP-based key
      }
    }
    return ipKeyGenerator(req.ip ?? req.socket?.remoteAddress ?? '0.0.0.0');
  },
});

// Inline CORS middleware — equivalent to the cors package but with no extra dependency.
// CORS_ORIGIN is configured in config.ts from the CORS_ORIGIN / BASE_URL env vars.
// When false (the default) no cross-origin access is granted.
app.use((req: Request, res: Response, next: NextFunction): void => {
  const requestOrigin = req.headers.origin;

  // Resolve the permitted origin header value from the configuration (not from the request).
  // Reflecting the request origin directly would allow any origin through if validation is
  // accidentally bypassed; using the configured value is strictly safer.
  let allowedOriginHeader: string | null = null;
  let withCredentials = false;

  if (CORS_ORIGIN !== false && CORS_ORIGIN !== '*') {
    // Specific origin(s): look up the request origin in the allowlist and, if found, use the
    // *configured* value (not the raw request header) in the response.
    const match = Array.isArray(CORS_ORIGIN)
      ? CORS_ORIGIN.find(o => o === requestOrigin)
      : CORS_ORIGIN === requestOrigin ? CORS_ORIGIN : undefined;

    if (match) {
      allowedOriginHeader = match;
      withCredentials = true;
    }
  } else if (CORS_ORIGIN === '*') {
    // Wildcard: allow any origin, but credentials are not permitted with a wildcard.
    allowedOriginHeader = '*';
  }

  if (allowedOriginHeader !== null) {
    res.setHeader('Access-Control-Allow-Origin', allowedOriginHeader);
    res.setHeader('Access-Control-Allow-Methods', 'GET,HEAD,PUT,PATCH,POST,DELETE');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    if (withCredentials) {
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
    }
  }

  // Handle preflight — always respond 204 (headers already set above if allowed)
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }

  next();
});
// Security headers (helmet must come before static/route middleware)
app.use(helmet({
  // Allow the service worker to load and scripts to run from the same origin.
  // Inline scripts are used by the SPA, so 'unsafe-inline' is kept for scripts.
  // Do not allow 'unsafe-eval'; the app should not require string-to-code execution.
  // Cloudflare Turnstile CAPTCHA script and iframe are allowed from challenges.cloudflare.com
  contentSecurityPolicy: {
    directives: {
      // Local HTTP previews need HTTP assets; public production pages keep
      // Helmet's HTTPS-upgrade safeguard, including when served via a tunnel.
      upgradeInsecureRequests: process.env.NODE_ENV === 'production' ? [] : null,
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", "https://challenges.cloudflare.com"],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'", "https://challenges.cloudflare.com"],
      fontSrc: ["'self'"],
      objectSrc: ["'none'"],
      workerSrc: ["'self'"],
      frameSrc: ["'self'", "https://challenges.cloudflare.com"],
      childSrc: ["'self'", "https://challenges.cloudflare.com"],
    },
  },
}));

// Permissions Policy header - allow Turnstile iframe to access features it needs
app.use((_req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  next();
});
// Amazon's adapter must see the original body before any JSON parser runs.
// Both signature and timestamp verification stay enabled in every environment.
if (alexaConfigured()) {
  const alexaAdapter = new ExpressAdapter(createAlexaSkill(alexaConfig().skillId), true, true);
  app.post('/api/alexa/skill', generalLimiter, alexaAdapter.getRequestHandlers());
} else {
  app.post('/api/alexa/skill', generalLimiter, (_req, res) => { res.status(503).json({ error: 'Alexa integration is not configured' }); });
}
app.use(express.json({ limit: '50kb' }));
app.use('/alexa', generalLimiter, express.urlencoded({ extended: false, limit: '10kb' }), alexaRoutes);

// ─── Health-check endpoint (exempt from auth and rate limiting) ──────────────
app.get('/readyz', (_req, res) => {
  res.json({ ok: true, service: 'taskit', version: APP_VERSION, timestamp: new Date().toISOString() });
});

// Version endpoint
app.get('/api/version', (_req, res) => {
  res.json({ version: APP_VERSION });
});

// ─── Public ICS calendar feed ─────────────────────────────────────────────────
// GET /calendar/:token/tasks.ics — returns a valid iCalendar (.ics) file for the user
// The token acts as a secret — no session or JWT required.
app.get('/calendar/:token/tasks.ics', generalLimiter, (req, res): void => {
  const token = routeParam(req.params.token);
  if (!token || token.length !== 64 || !/^[0-9a-f]+$/.test(token)) {
    res.status(404).send('Not found');
    return;
  }

  const user = db.prepare('SELECT id, username FROM users WHERE ics_token = ?').get(token) as
    | { id: string; username: string }
    | undefined;

  if (!user) {
    res.status(404).send('Not found');
    return;
  }

  const brand = getBrand(req);
  const userId = user.id;

  const tasks = db.prepare(`
    SELECT t.id, t.title, t.details, t.status, t.due_date, t.group_id, t.created_at, t.updated_at,
           tt.name AS type_name,
           g.name AS group_name
    FROM tasks t
    JOIN task_types tt ON tt.id = t.type_id
    LEFT JOIN groups g ON g.id = t.group_id
    WHERE t.archived = 0
      AND t.due_date IS NOT NULL
      AND (
        t.created_by = ?
        OR (t.group_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM task_assignees ta WHERE ta.task_id = t.id AND ta.user_id = ?
        ))
        OR (t.group_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM group_members gm WHERE gm.group_id = t.group_id AND gm.user_id = ?
        ))
      )
    ORDER BY t.due_date ASC
  `).all(userId, userId, userId) as Array<{
    id: string; title: string; details: string | null; status: string;
    due_date: number; group_id: string | null; created_at: number; updated_at: number;
    type_name: string; group_name: string | null;
  }>;

  const escIcs = (s: string) =>
    s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');

  const toIcsDate = (ts: number) => {
    const d = new Date(ts);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
  };

  const foldLine = (line: string): string => {
    const out: string[] = [];
    while (line.length > 75) {
      out.push(line.slice(0, 75));
      line = ' ' + line.slice(75);
    }
    out.push(line);
    return out.join('\r\n');
  };

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:-//${brand.name}//${brand.name} Task Manager//EN`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${brand.name} – ${escIcs(user.username)}`,
    'X-WR-TIMEZONE:UTC',
  ];

  for (const t of tasks) {
    const groupPrefix = t.group_name ? `[${t.group_name}] ` : '';
    const summary = groupPrefix + t.title;
    const dtDue = toIcsDate(t.due_date);
    const dtCreated = toIcsDate(t.created_at);
    const dtStamp = toIcsDate(t.updated_at);
    const uidDomain = new URL(brand.baseUrl).hostname;
    const uid = `${t.id}@${uidDomain}`;
    const descParts: string[] = [];
    if (t.details) descParts.push(t.details);
    descParts.push(`Type: ${t.type_name}`);
    if (t.group_name) descParts.push(`Group: ${t.group_name}`);
    descParts.push(`Status: ${t.status.replace(/_/g, ' ')}`);
    const description = descParts.join('\n');

    lines.push('BEGIN:VEVENT');
    lines.push(foldLine(`UID:${uid}`));
    lines.push(foldLine(`SUMMARY:${escIcs(summary)}`));
    lines.push(foldLine(`DESCRIPTION:${escIcs(description)}`));
    lines.push(`DTSTART:${dtDue}`);
    lines.push(`DTEND:${dtDue}`);
    lines.push(`DTSTAMP:${dtStamp}`);
    lines.push(`CREATED:${dtCreated}`);
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');

  const body = lines.join('\r\n') + '\r\n';

  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${brand.id}-tasks.ics"`);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.send(body);
});

// API routes
// Auth endpoints use separate buckets so harmless reads or repeated password-reset
// requests cannot exhaust the password-login quota for the same client.
app.use('/api/auth/turnstile', authReadLimiter);
app.use('/api/auth/login', authLoginLimiter);
app.use('/api/auth/verify-otp', authOtpLimiter);
app.use('/api/auth/register', authEmailLimiter);
app.use('/api/auth/magic-link', authEmailLimiter);
app.use('/api/auth/forgot-password', authEmailLimiter);
app.use('/api/auth/reset-password', authEmailLimiter);
app.post('/api/auth/asset-session', authReadLimiter, authMiddleware, createAssetSession);
app.delete('/api/auth/asset-session', clearAssetSession);
app.use('/api/auth', (_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); }, authRoutes);
app.use('/api/promote', authReadLimiter, promoteRoutes);
app.use('/api/groups', authenticatedLimiter, groupRoutes);
app.use('/api/tasks', authenticatedLimiter, taskRoutes);
app.use('/api/task-types', authenticatedLimiter, taskTypeRoutes);
app.use('/api/admin', authenticatedLimiter, adminRoutes);
app.use('/api/users', authenticatedLimiter, userRoutes);
app.use('/api/gamification', authenticatedLimiter, gamificationRoutes);
app.use('/api/friends', authenticatedLimiter, friendRoutes);
app.use('/api/push', authenticatedLimiter, pushRoutes);

// Serve sw.js dynamically so its CACHE_NAME always reflects the current app
// version. The SW's activate handler deletes every cache whose name doesn't
// match CACHE_NAME, so changing the name on each deploy automatically cleans
// up the previous version's cached assets — even if checkVersion() never
// runs (e.g. on a first load after an update, or while offline).
app.get('/sw.js', (req, res) => {
  res.setHeader('Content-Type', 'application/javascript; charset=UTF-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Service-Worker-Allowed', '/');
  res.send(renderBrandAsset('sw.js', getBrand(req)).replace(/__APP_VERSION__/g, APP_VERSION));
});

// Render the original source templates before the static middleware can serve
// them. Both / and /index.html use the same handler as the SPA fallback.
function sendApp(req: Request, res: Response): void {
  const sendSignIn = () => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.vary('Cookie');
    res.vary('Authorization');
    res.type('html').send(renderBrandAsset('auth.html', getBrand(req)));
  };
  // Public entry points contain authentication UI only, never the SPA source.
  try {
    if (req.query.token || req.query.resetToken) { sendSignIn(); return; }
    req.user = verifyAuthToken(assetToken(req));
  } catch { sendSignIn(); return; }
  res.setHeader('Cache-Control', 'private, no-store');
  res.vary('Cookie');
  res.vary('Authorization');
  res.type('html').send(renderApplication(getBrand(req), req.user.role === 'admin'));
}
// Public copy and SEO metadata are served verbatim from their static source.
// Existing emailed and shared links still reach the app's token/invite handlers.
const appEntryParameters = ['auth', 'token', 'resetToken', 'invite', 'friend', 'referral', 'page', 'task', 'arcadePreview'];
app.get(['/', '/index.html'], staticLimiter, (req, res) => {
  if (getBrand(req).id === 'taskwhack' && !appEntryParameters.some(key => Object.prototype.hasOwnProperty.call(req.query, key))) {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(__dirname, '..', '..', 'public', 'taskwhack-homepage.html'));
    return;
  }
  sendApp(req, res);
});
app.get(['/app', '/app/*path'], staticLimiter, sendApp);
app.get('/auth.html', staticLimiter, (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.type('html').send(renderBrandAsset('auth.html', getBrand(req)));
});
app.get('/howto.html', (_req, res) => { res.redirect('/user-guide.html'); });
app.get('/og-image.png', staticLimiter, (req, res) => {
  const filename = getBrand(req).id === 'taskwhack' ? 'taskwhack-og-image.png' : 'og-image.png';
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, '..', '..', 'public', filename));
});
for (const [filename, contentType] of [
  ['privacy-policy.html', 'text/html'], ['user-guide.html', 'text/html'],
  ['manifest.json', 'application/manifest+json'], ['llms.txt', 'text/plain'],
  ['robots.txt', 'text/plain'], ['sitemap.xml', 'application/xml'],
]) {
  app.get('/' + filename, staticLimiter, (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.type(contentType).send(renderBrandAsset(filename, getBrand(req)));
  });
}

// Serve static frontend files.
// Uses a dedicated high-limit rate-limiter (staticLimiter) rather than the
// general API limiter so that a page-load burst of concurrent asset requests
// (HTML + CSS + JS + icons) never exhausts the API quota — this is especially
// important when the server runs behind a reverse proxy or CDN that presents
// all upstream clients under a single IP address.
// Only games/public is web-accessible; server-side files stay private.
// Default-deny resource serving: new files are private unless explicitly public.
const publicFiles = new Set([
  '/taskwhack-homepage.html', '/taskwhack-homepage.css', '/auth.css', '/tailwind.css',
  '/js/auth.js', '/js/taskwhack-homepage.js', '/favicon.png', '/apple-touch-icon.png',
  '/js/alexa-link.js',
  '/og-image.png', '/taskwhack-og-image.png', '/android.png', '/RKlogo.png',
]);
app.use(staticLimiter, (req, res, next) => {
  let pathname: string;
  try { pathname = decodeURIComponent(req.path); } catch { res.sendStatus(400); return; }
  // Never serve the raw shell through encoded/case variants or static indexes.
  if (/(^|[\\/])index\.html/i.test(pathname)) { res.sendStatus(404); return; }
  if (publicFiles.has(pathname) || /^\/icons\/[a-zA-Z0-9_-]+\.png$/.test(pathname)) {
    next();
    return;
  }
  assetAuth(req, res, next);
});
const gamesPublicDir = path.join(__dirname, '..', 'games', 'public');
for (const [filename, contentType, routes] of [
  ['games/arcade-game-guide.html', 'text/html', ['/arcade-game-guide.html', '/games/arcade-game-guide.html']],
  ['games/labyrinth/labyrinth.html', 'text/html', ['/labyrinth/labyrinth.html', '/games/labyrinth/labyrinth.html']],
  ['games/js/game-labyrinth.js', 'application/javascript', ['/js/game-labyrinth.js', '/games/js/game-labyrinth.js']],
] as const) {
  app.get([...routes], staticLimiter, (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.type(contentType).send(renderBrandAsset(filename, getBrand(req)));
  });
}
const gameAssets = express.static(gamesPublicDir, {
  setHeaders: (res) => { res.setHeader('Cache-Control', 'private, no-store'); },
});
app.use('/games', staticLimiter, gameAssets, (_req, res) => { res.sendStatus(404); });
// Compatibility for cached clients and existing links, without duplicate files.
app.use('/labyrinth', staticLimiter, express.static(path.join(gamesPublicDir, 'labyrinth'), { setHeaders: res => { res.setHeader('Cache-Control', 'private, no-store'); } }));
app.get(/^\/js\/(game-[a-zA-Z0-9_-]+\.js)$/, staticLimiter, (req, res, next) => {
  const filename = routeParam(req.params[0]);
  res.sendFile(path.join(gamesPublicDir, 'js', filename), err => { if (err) next(err); });
});

app.use(staticLimiter, express.static(path.join(__dirname, '..', '..', 'public'), {
  index: false,
  setHeaders: (res, filePath) => {
    if (res.getHeader('Cache-Control') === 'private, no-store') return;
    if (filePath.endsWith('.html')) {
      // Always revalidate HTML shells/pages so clients pick up new asset
      // fingerprints immediately, even when the Service Worker has been bypassed
      // or not yet active. This includes standalone iframe pages such as
      // /labyrinth/labyrinth.html.
      res.setHeader('Cache-Control', 'no-cache');
      return;
    }
    // Explicitly declare MIME types for CSS and JavaScript files.
    // Some reverse proxies and CDNs strip or alter Content-Type headers; by
    // setting it here we ensure the browser always receives the correct type.
    // Combined with Helmet's X-Content-Type-Options: nosniff, an incorrect or
    // missing Content-Type would silently prevent CSS/JS from being applied —
    // the explicit header removes that risk regardless of the deployment
    // environment (direct server, nginx proxy, Cloudflare, etc.).
    if (filePath.endsWith('.css')) {
      res.setHeader('Content-Type', 'text/css; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
    } else if (filePath.endsWith('.js')) {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
    } else {
      // Images, fonts, manifests and other static assets — allow caching with
      // revalidation so browsers and CDNs can serve them efficiently without
      // storing them forever (they have no fingerprint in their filename).
      res.setHeader('Cache-Control', 'public, max-age=86400');
    }
  },
}));

// SPA fallback
app.use((_req, res) => { res.sendStatus(404); });

startScheduler();

app.listen(PORT, () => {
  console.log(`TaskIt! server running on port ${PORT}`);
});

export default app;
