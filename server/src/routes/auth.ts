import { getBaseUrl, getBrand } from '../branding';
import { turnstileProfileId, expectedTurnstileHostname } from '../turnstile-profiles';
import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import db from '../db';
import { JWT_SECRET, MAX_LOGIN_ATTEMPTS, LOCKOUT_MINUTES, ADMIN_EMAIL } from '../config';
import { sendMagicLink, sendOTP, sendPasswordReset } from '../services/mail';
import { ALLOWED_LOCALES } from '../constants';
import { awardEventXp } from '../services/gamification';
import { recordReferral, creditVerifiedReferral } from '../services/referrals';

const router = Router();

// Basic email format guard (no regex to avoid ReDoS risk).
function isValidEmail(email: string): boolean {
  const at = email.indexOf('@');
  if (at < 1 || email.indexOf('@', at + 1) !== -1) return false;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (!local || !domain) return false;
  const lastDot = domain.lastIndexOf('.');
  if (lastDot < 1 || lastDot === domain.length - 1) return false;
  return !/\s/.test(email);
}

// Maximum input lengths for registration fields
const MAX_USERNAME_LEN = 50;
const MAX_EMAIL_LEN = 254; // RFC 5321 maximum
const MAX_PASSWORD_LEN = 128; // bcrypt silently truncates at 72; we enforce a hard cap
const MAX_OTP_ATTEMPTS = 5;
const WEB_SESSION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function signAuthToken(
  user: { id: string; username: string; email: string; role: string; locale: string; token_version: number | null },
  maxAgeMs: number
) {
  const expiresAt = Date.now() + maxAgeMs;
  const token = jwt.sign(
    { id: user.id, username: user.username, email: user.email, role: user.role, locale: user.locale, token_version: user.token_version ?? 0 },
    JWT_SECRET,
    { algorithm: 'HS256', expiresIn: Math.floor(maxAgeMs / 1000) }
  );
  return { token, expiresAt };
}

// Verify Turnstile CAPTCHA token with Cloudflare
async function verifyTurnstileToken(token: unknown, secret: string, hostname: string | null): Promise<{ success: boolean; errorCodes: string[] }> {
  if (typeof token !== 'string' || !token || token.length > 2048 || !hostname) {
    return { success: false, errorCodes: ['invalid-input-response'] };
  }

  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret, response: token }),
      signal: AbortSignal.timeout(10000),
    });

    if (!response.ok) {
      console.error('[Turnstile] Verification endpoint returned', response.status);
      return { success: false, errorCodes: ['internal-error'] };
    }

    const data = (await response.json()) as { success?: boolean; hostname?: string; action?: string; 'error-codes'?: string[] };
    if (data.success === true && (data.hostname !== hostname || data.action !== 'auth')) {
      return { success: false, errorCodes: ['hostname-or-action-mismatch'] };
    }
    return { success: data.success === true, errorCodes: Array.isArray(data['error-codes']) ? data['error-codes'] : [] };
  } catch (err) {
    console.error('[Turnstile] Verification failed:', err);
    return { success: false, errorCodes: ['internal-error'] };
  }
}

async function checkTurnstile(req: Request, res: Response): Promise<boolean> {
  const turnstileSettings = db.prepare('SELECT enabled, site_key, secret_key FROM turnstile_settings WHERE id = ?').get(turnstileProfileId(req)) as
    { enabled: number; site_key: string; secret_key: string } | undefined;
  if (turnstileSettings?.enabled) {
    if (!turnstileSettings.site_key.trim() || !turnstileSettings.secret_key.trim()) {
      console.error('[Turnstile] Enabled but the saved key pair is incomplete');
      res.status(503).json({ error: 'The security check is not configured correctly. Please contact the site administrator.' });
      return false;
    }
    const verification = await verifyTurnstileToken(req.body?.turnstileToken, turnstileSettings.secret_key.trim(), expectedTurnstileHostname(req));
    if (!verification.success) {
      console.warn('[Turnstile] Verification rejected:', verification.errorCodes);
      const unavailable = verification.errorCodes.some(code => ['missing-input-secret', 'invalid-input-secret', 'internal-error'].includes(code));
      res.status(unavailable ? 503 : 400).json({ error: unavailable
        ? 'The security check is temporarily unavailable. Please try again or contact the site administrator.'
        : verification.errorCodes.includes('timeout-or-duplicate')
          ? 'Your security check expired or was already used. Please complete it again.'
          : 'CAPTCHA verification failed. Please complete the security check and try again.' });
      return false;
    }
  }

  return true;
}

// Validate challenges before sign-in or recovery can change account state or send mail.
router.post(['/login', '/verify-otp', '/magic-link', '/forgot-password', '/reset-password'], async (req, res, next) => {
  if (await checkTurnstile(req, res)) next();
});

interface UserRow {
  id: string;
  username: string;
  email: string;
  password_hash: string;
  role: string;
  failed_logins: number;
  locked_until: number | null;
  email_verified: number;
  two_factor_enabled: number;
  token_version: number | null;
  locale: string;
}

// POST /api/auth/register
// Creates an unverified account and sends an email verification magic link.
router.post('/register', async (req: Request, res: Response): Promise<void> => {
  const { username, email, password, locale, referral } = req.body;

  if (!username || !email || !password) {
    res.status(400).json({ error: 'username, email, and password are required' });
    return;
  }

  if (typeof username !== 'string' || username.trim().length === 0 || username.length > MAX_USERNAME_LEN) {
    res.status(400).json({ error: `Username must be between 1 and ${MAX_USERNAME_LEN} characters` });
    return;
  }

  if (typeof email !== 'string' || email.trim().length > MAX_EMAIL_LEN || !isValidEmail(email.trim())) {
    res.status(400).json({ error: 'Invalid email address' });
    return;
  }

  if (typeof password !== 'string' || password.length < 8 || password.length > MAX_PASSWORD_LEN) {
    res.status(400).json({ error: `Password must be between 8 and ${MAX_PASSWORD_LEN} characters` });
    return;
  }

  if (!await checkTurnstile(req, res)) return;

  const normalizedEmail = email.trim().toLowerCase();

  // Default to British English; reject unrecognised locale tags
  const userLocale: string = locale && ALLOWED_LOCALES.has(locale) ? locale : 'en-GB';

  const existing = db.prepare('SELECT id FROM users WHERE email = ? OR username = ?').get(normalizedEmail, username.trim());
  if (existing) {
    res.status(409).json({ error: 'Email or username already in use' });
    return;
  }

  const baseUrl = getBaseUrl(req);
  if (!baseUrl) {
    res.status(500).json({ error: 'BASE_URL must be configured to send verification emails.' });
    return;
  }

  const passwordHash = bcrypt.hashSync(password, 10);
  const id = crypto.randomUUID();
  const now = Date.now();

  // Determine role: admin if ADMIN_EMAIL matches or if first user ever
  let role = 'user';
  if (ADMIN_EMAIL && normalizedEmail === ADMIN_EMAIL.toLowerCase()) {
    role = 'admin';
  } else {
    const userCount = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
    if (userCount.cnt === 0) {
      role = 'admin';
    }
  }

  db.transaction(() => {
    // Insert with email_verified = 0; magic link will flip this to 1
    db.prepare(
      `INSERT INTO users
        (id, username, email, password_hash, created_at, role, email_verified, locale, marketing_emails_opted_out, marketing_opt_out_token, gamification_enabled, onboarding_completed)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, 1, ?, 1, 0)`
    ).run(id, username.trim(), normalizedEmail, passwordHash, now, role, userLocale, crypto.randomUUID());
    db.prepare('UPDATE users SET brand_origin = ? WHERE id = ?').run(getBrand(req).baseUrl, id);
    recordReferral(id, referral);
  })();

  // Award sign-up XP; the welcome guide explains the Profile opt-out on first login.
  try {
    awardEventXp(id, 'signup');
  } catch (xpErr) {
    console.error('[auth/register] Failed to award signup XP:', xpErr);
  }

  // Generate and store a verification magic token
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = now + 15 * 60 * 1000; // 15 minutes
  db.prepare(
    'INSERT INTO magic_tokens (token, user_id, expires_at, used, created_at, purpose) VALUES (?, ?, ?, 0, ?, ?)'
  ).run(token, id, expiresAt, now, 'verify');

  try {
    await sendMagicLink(normalizedEmail, token, baseUrl, 'verify', getBrand(req));
  } catch (err) {
    console.error('[auth] Failed to send verification email:', err);
  }

  res.status(201).json({ message: 'Registration successful. Please check your email to verify your account before signing in.' });
});

// POST /api/auth/login
// Validates credentials, then sends an OTP when the user has 2FA enabled.
router.post('/login', async (req: Request, res: Response): Promise<void> => {
  const { email, password } = req.body;

  if (!email || !password) {
    res.status(400).json({ error: 'email and password are required' });
    return;
  }

  const normalizedLoginEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  console.debug('[auth/login] Login attempt for:', normalizedLoginEmail);
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(normalizedLoginEmail) as UserRow | undefined;

  // Check if account is locked
  if (user && user.locked_until && user.locked_until > Date.now()) {
    console.debug('[auth/login] Account is locked until:', new Date(user.locked_until).toISOString());
    res.status(423).json({ error: 'Account locked. Please contact an administrator.' });
    return;
  }

  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    if (user) {
      const newFailedLogins = (user.failed_logins || 0) + 1;
      console.debug('[auth/login] Invalid password for known account. Failed attempts:', newFailedLogins);
      if (newFailedLogins >= MAX_LOGIN_ATTEMPTS) {
        const lockedUntil = Date.now() + LOCKOUT_MINUTES * 60 * 1000;
        db.prepare('UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?').run(
          newFailedLogins, lockedUntil, user.id
        );
        console.debug('[auth/login] Account locked until:', new Date(lockedUntil).toISOString());
      } else {
        db.prepare('UPDATE users SET failed_logins = ? WHERE id = ?').run(newFailedLogins, user.id);
      }
    } else {
      console.debug('[auth/login] No account found for that email');
    }
    // Keep the response intentionally generic so login cannot reveal which field failed.
    res.status(401).json({ error: 'Username or password is incorrect.' });
    return;
  }

  // Check email verification
  if (!user.email_verified) {
    console.debug('[auth/login] Email not verified for user:', user.id);
    res.status(403).json({ error: 'Email address not yet verified. Please check your inbox for the verification link.' });
    return;
  }

  // Credentials valid — reset failed-login counter
  db.prepare('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?').run(user.id);
  if (user.two_factor_enabled === 0) {
    const { token, expiresAt } = signAuthToken(user, WEB_SESSION_MS);
    db.prepare('UPDATE users SET brand_origin = ? WHERE id = ?').run(getBrand(req).baseUrl, user.id);
    res.json({
      token,
      expiresAt,
      expiresInSeconds: Math.floor(WEB_SESSION_MS / 1000),
      user: { id: user.id, username: user.username, email: user.email, role: user.role, locale: user.locale },
    });
    return;
  }
  console.debug('[auth/login] Credentials valid for user:', user.id, '— generating OTP');

  // Generate a 6-digit OTP for 2FA.
  // Store only the SHA-256 hash so that a database leak does not expose pending codes.
  const code = String(crypto.randomInt(100000, 1000000));
  const codeHash = crypto.createHash('sha256').update(code).digest('hex');
  const sessionId = crypto.randomUUID();
  const expiresAt = Date.now() + 10 * 60 * 1000; // 10 minutes

  db.prepare(
    'INSERT INTO otp_tokens (id, user_id, code, expires_at, used, created_at) VALUES (?, ?, ?, ?, 0, ?)'
  ).run(sessionId, user.id, codeHash, expiresAt, Date.now());

  console.debug('[auth/login] OTP session created:', sessionId, '— attempting SMTP send to:', user.email);
  try {
    await sendOTP(user.email, code, getBrand(req));
    console.debug('[auth/login] OTP email sent successfully to:', user.email);
  } catch (err) {
    console.error('[auth/login] Failed to send OTP email to', user.email, ':', err);
  }

  res.json({ status: 'otp_required', sessionId });
});

// POST /api/auth/verify-otp
// Second step of password login: validates the email OTP and issues a JWT.
router.post('/verify-otp', (req: Request, res: Response): void => {
  const { sessionId, code } = req.body;

  if (!sessionId || !code) {
    res.status(400).json({ error: 'sessionId and code are required' });
    return;
  }

  const otpRow = db.prepare('SELECT * FROM otp_tokens WHERE id = ?').get(sessionId) as
    | { id: string; user_id: string; code: string; expires_at: number; used: number; failed_attempts: number }
    | undefined;

  if (!otpRow || otpRow.used === 1 || otpRow.expires_at < Date.now()) {
    res.status(400).json({ error: 'Invalid or expired verification code' });
    return;
  }

  if ((otpRow.failed_attempts || 0) >= MAX_OTP_ATTEMPTS) {
    db.prepare('UPDATE otp_tokens SET used = 1 WHERE id = ?').run(sessionId);
    res.status(429).json({ error: 'Too many incorrect verification attempts. Please sign in again to request a new code.' });
    return;
  }

  // Compare SHA-256 hash of the submitted code against the stored hash using
  // a timing-safe equality check to prevent timing-based enumeration attacks.
  const submittedHash = crypto.createHash('sha256').update(String(code).trim()).digest();
  const storedHash = Buffer.from(otpRow.code, 'hex');
  const codeMatch = submittedHash.length === storedHash.length &&
    crypto.timingSafeEqual(submittedHash, storedHash);
  if (!codeMatch) {
    const nextFailedAttempts = (otpRow.failed_attempts || 0) + 1;
    const invalidate = nextFailedAttempts >= MAX_OTP_ATTEMPTS;
    db.prepare('UPDATE otp_tokens SET failed_attempts = ?, used = ? WHERE id = ?').run(
      nextFailedAttempts,
      invalidate ? 1 : 0,
      sessionId
    );
    res.status(invalidate ? 429 : 401).json({
      error: invalidate
        ? 'Too many incorrect verification attempts. Please sign in again to request a new code.'
        : 'Incorrect verification code',
      attemptsRemaining: Math.max(0, MAX_OTP_ATTEMPTS - nextFailedAttempts),
    });
    return;
  }

  db.prepare('UPDATE otp_tokens SET used = 1 WHERE id = ?').run(sessionId);

  const user = db.prepare('SELECT id, username, email, role, locale, token_version FROM users WHERE id = ?').get(otpRow.user_id) as
    | { id: string; username: string; email: string; role: string; locale: string; token_version: number | null }
    | undefined;

  if (!user) {
    res.status(400).json({ error: 'User not found' });
    return;
  }

  const maxAgeMs = WEB_SESSION_MS;
  const { token, expiresAt } = signAuthToken(user, maxAgeMs);
  db.prepare('UPDATE users SET brand_origin = ? WHERE id = ?').run(getBrand(req).baseUrl, user.id);
  res.json({
    token,
    expiresAt,
    expiresInSeconds: Math.floor(maxAgeMs / 1000),
    user: { id: user.id, username: user.username, email: user.email, role: user.role, locale: user.locale },
  });
});

// POST /api/auth/magic-link
router.post('/magic-link', async (req: Request, res: Response): Promise<void> => {
  const { email } = req.body;
  const ALWAYS_OK = { message: 'If that email is registered, a login link has been sent.' };

  if (!email) {
    console.debug('[auth/magic-link] No email provided in request body');
    res.json(ALWAYS_OK);
    return;
  }

  const baseUrl = getBaseUrl(req);
  if (!baseUrl) {
    res.status(500).json({ error: 'BASE_URL must be configured to send login links.' });
    return;
  }

  const normalizedMagicEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  console.debug('[auth/magic-link] Request for:', normalizedMagicEmail);
  const user = db.prepare('SELECT id, email FROM users WHERE email = ?').get(normalizedMagicEmail) as
    | { id: string; email: string }
    | undefined;

  if (!user) {
    console.debug('[auth/magic-link] No account found for that email — returning generic OK');
    res.json(ALWAYS_OK);
    return;
  }

  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  const expiresAt = now + 15 * 60 * 1000; // 15 minutes

  db.prepare(
    'INSERT INTO magic_tokens (token, user_id, expires_at, used, created_at, purpose) VALUES (?, ?, ?, 0, ?, ?)'
  ).run(token, user.id, expiresAt, now, 'login');

  console.debug('[auth/magic-link] Token created; attempting SMTP send to:', user.email, '| baseUrl:', baseUrl);
  try {
    await sendMagicLink(user.email, token, baseUrl, 'login', getBrand(req));
    console.debug('[auth/magic-link] Magic link email sent successfully to:', user.email);
  } catch (err) {
    console.error('[auth/magic-link] Failed to send magic link email to', user.email, ':', err);
  }

  res.json(ALWAYS_OK);
});

// GET /api/auth/magic-link/verify
router.get('/magic-link/verify', (req: Request, res: Response): void => {
  const { token } = req.query;

  if (!token || typeof token !== 'string') {
    res.status(400).json({ error: 'Token is required' });
    return;
  }

  const magicToken = db.prepare(
    'SELECT * FROM magic_tokens WHERE token = ?'
  ).get(token) as { token: string; user_id: string; expires_at: number; used: number; purpose: string } | undefined;

  if (!magicToken) {
    res.status(400).json({ error: 'Invalid or expired token' });
    return;
  }

  if (magicToken.used === 1 || magicToken.expires_at < Date.now()) {
    res.status(400).json({ error: 'Invalid or expired token' });
    return;
  }

  // Password-reset tokens must not be used for login
  if (magicToken.purpose === 'reset') {
    res.status(400).json({ error: 'Invalid or expired token' });
    return;
  }

  // Mark token as used and mark the user's email as verified
  db.transaction(() => {
    db.prepare('UPDATE magic_tokens SET used = 1 WHERE token = ?').run(token);
    db.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(magicToken.user_id);
    creditVerifiedReferral(magicToken.user_id);
  })();

  const user = db.prepare('SELECT id, username, email, role, locale, token_version FROM users WHERE id = ?').get(magicToken.user_id) as
    | { id: string; username: string; email: string; role: string; locale: string; token_version: number | null }
    | undefined;

  if (!user) {
    res.status(400).json({ error: 'User not found' });
    return;
  }

  const maxAgeMs = WEB_SESSION_MS;
  const { token: jwtToken, expiresAt } = signAuthToken(user, maxAgeMs);
  db.prepare('UPDATE users SET brand_origin = ? WHERE id = ?').run(getBrand(req).baseUrl, user.id);

  res.json({
    token: jwtToken,
    expiresAt,
    expiresInSeconds: Math.floor(maxAgeMs / 1000),
    user: { id: user.id, username: user.username, email: user.email, role: user.role, locale: user.locale },
  });
});

// POST /api/auth/forgot-password
// Sends a password-reset link to the supplied email address.  Always responds with the
// same generic message to avoid leaking whether an address is registered.
router.post('/forgot-password', async (req: Request, res: Response): Promise<void> => {
  const ALWAYS_OK = { message: 'If that email is registered, a password-reset link has been sent.' };
  const { email } = req.body;

  if (!email) {
    res.json(ALWAYS_OK);
    return;
  }

  const baseUrl = getBaseUrl(req);
  if (!baseUrl) {
    res.status(500).json({ error: 'BASE_URL must be configured to send password reset emails.' });
    return;
  }

  const normalizedResetEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const user = db.prepare('SELECT id, email FROM users WHERE email = ?').get(normalizedResetEmail) as
    | { id: string; email: string }
    | undefined;

  if (!user) {
    res.json(ALWAYS_OK);
    return;
  }

  const resetToken = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  const expiresAt = now + 15 * 60 * 1000; // 15 minutes

  db.prepare(
    'INSERT INTO magic_tokens (token, user_id, expires_at, used, created_at, purpose) VALUES (?, ?, ?, 0, ?, ?)'
  ).run(resetToken, user.id, expiresAt, now, 'reset');

  try {
    await sendPasswordReset(user.email, resetToken, baseUrl, getBrand(req));
  } catch (err) {
    console.error('[auth] Failed to send password-reset email:', err);
  }

  res.json(ALWAYS_OK);
});

// POST /api/auth/reset-password
// Validates a password-reset token and sets a new password.
router.post('/reset-password', async (req: Request, res: Response): Promise<void> => {
  const { token, newPassword } = req.body;

  if (!token || !newPassword) {
    res.status(400).json({ error: 'token and newPassword are required' });
    return;
  }

  if (typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > MAX_PASSWORD_LEN) {
    res.status(400).json({ error: `Password must be between 8 and ${MAX_PASSWORD_LEN} characters` });
    return;
  }

  const magicToken = db.prepare(
    "SELECT * FROM magic_tokens WHERE token = ? AND purpose = 'reset'"
  ).get(token) as { token: string; user_id: string; expires_at: number; used: number } | undefined;

  if (!magicToken || magicToken.used === 1 || magicToken.expires_at < Date.now()) {
    res.status(400).json({ error: 'Invalid or expired reset token' });
    return;
  }

  const passwordHash = bcrypt.hashSync(newPassword, 10);
  db.prepare('UPDATE magic_tokens SET used = 1 WHERE token = ?').run(token);
  db.prepare(
    'UPDATE users SET password_hash = ?, failed_logins = 0, locked_until = NULL, token_version = COALESCE(token_version, 0) + 1 WHERE id = ?'
  ).run(passwordHash, magicToken.user_id);

  res.json({ message: 'Password has been reset. You can now sign in with your new password.' });
});

// GET /api/auth/turnstile (public)
// Returns Turnstile site key and enabled status (no authentication required)
// Used by all public account forms to initialize CAPTCHA
router.get('/turnstile', (req: Request, res: Response): void => {
  const row = db.prepare('SELECT site_key, enabled FROM turnstile_settings WHERE id = ?').get(turnstileProfileId(req)) as { site_key: string; enabled: number } | undefined;
  if (!row) {
    res.status(404).json({ error: 'Turnstile settings not found' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ site_key: row.site_key, enabled: row.enabled === 1 });
});

export default router;
