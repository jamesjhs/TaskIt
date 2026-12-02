import { BrandProfile, TASKIT_BRAND } from '../branding';
import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import db from '../db';

const DEFAULT_FROM = process.env.SMTP_DEFAULT_FROM || 'noreply@taskit.jahosi.co.uk';

type TaskItMailOptions = {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
};

/** Strip CR and LF characters from a string to prevent email header injection. */
function sanitizeHeaderValue(s: string): string {
  return s.replace(/[\r\n]+/g, ' ');
}

/** Escape special HTML characters to prevent injection in HTML email bodies. */
function escHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}

interface SmtpSettings {
  host: string;
  port: number;
  secure: number;
  username: string;
  pass: string;
  from_addr: string;
  enabled: number;
}

export async function getTransporter(): Promise<Transporter | null> {
  const settings = db.prepare('SELECT * FROM smtp_settings WHERE id = 1').get() as SmtpSettings | undefined;
  if (!settings || !settings.enabled || !settings.host) {
    console.debug('[mail] getTransporter: SMTP not configured or disabled (host:', settings?.host || 'unset', ', enabled:', settings?.enabled ?? 0, ')');
    return null;
  }
  console.debug('[mail] getTransporter: building transporter for', settings.host + ':' + settings.port, '| secure:', settings.secure === 1, '| auth:', !!settings.username);
  return nodemailer.createTransport(
    {
      host: settings.host,
      port: settings.port,
      secure: settings.secure === 1,
      auth: settings.username ? { user: settings.username, pass: settings.pass } : undefined,
    },
    {
      disableFileAccess: true,
      disableUrlAccess: true,
    }
  );
}

function sendTaskItMail(transporter: Transporter, options: TaskItMailOptions) {
  return transporter.sendMail({
    ...options,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
}

function brandedFrom(address: string, brand: BrandProfile): string {
  // Keep the verified SMTP mailbox, replacing only its display name.
  const mailbox = address.match(/<([^<>]+)>/)?.[1] || address;
  return `${brand.name} <${mailbox}>`;
}

export { escHtml, sanitizeHeaderValue };

export async function sendMagicLink(to: string, token: string, baseUrl: string, purpose: 'login' | 'verify' = 'login', brand: BrandProfile = TASKIT_BRAND): Promise<void> {
  console.debug('[mail] sendMagicLink called for purpose:', purpose, '| recipient:', to);
  const transporter = await getTransporter();
  const link = `${baseUrl}?token=${token}`;

  if (!transporter) {
    console.warn('[mail] SMTP not configured or disabled — magic link not emailed');
    console.info(`[mail] Magic link (${purpose}) for ${to}: ${link}`);
    return;
  }
  const settings = db.prepare('SELECT from_addr FROM smtp_settings WHERE id = 1').get() as { from_addr: string } | undefined;
  const from = brandedFrom(settings?.from_addr || DEFAULT_FROM, brand);

  const isVerify = purpose === 'verify';
  const subject = isVerify ? `Verify your ${brand.name} account` : `Your ${brand.name} login link`;
  const intro = isVerify
    ? `Click the link below to verify your email address and activate your ${brand.name} account (expires in 15 minutes):`
    : `Click the link below to sign in to ${brand.name} (expires in 15 minutes):`;

  console.debug('[mail] Sending magic link email to:', to, '| subject:', subject, '| from:', from);
  try {
    const info = await sendTaskItMail(transporter, {
      from,
      to,
      subject,
      text: `${intro}\n\n${link}\n\nIf you did not request this, you can safely ignore this email.`,
      html: `<p>${intro}</p><p><a href="${escHtml(link)}">${escHtml(link)}</a></p><p>If you did not request this, you can safely ignore this email.</p>`,
    });
    console.debug('[mail] Magic link email accepted by SMTP server. messageId:', (info as { messageId?: string }).messageId);
  } catch (err) {
    console.error('[mail] SMTP error sending magic link to', to, ':', err);
    console.info(`[mail] Magic link (${purpose}) fallback for ${to}: ${link}`);
    throw err;
  }
}

export async function sendOTP(to: string, code: string, brand: BrandProfile = TASKIT_BRAND): Promise<void> {
  console.debug('[mail] sendOTP called for recipient:', to);
  const transporter = await getTransporter();

  if (!transporter) {
    console.warn('[mail] SMTP not configured or disabled — OTP not emailed');
    console.info(`[mail] 2FA OTP for ${to}: ${code}`);
    return;
  }
  const settings = db.prepare('SELECT from_addr FROM smtp_settings WHERE id = 1').get() as { from_addr: string } | undefined;
  const from = brandedFrom(settings?.from_addr || DEFAULT_FROM, brand);

  console.debug('[mail] Sending OTP email to:', to, '| from:', from);
  try {
    const info = await sendTaskItMail(transporter, {
      from,
      to,
      subject: `Your ${brand.name} verification code`,
      text: `Your ${brand.name} two-factor authentication code is: ${code}\n\nThis code expires in 10 minutes. Do not share it with anyone.`,
      html: `<p>Your ${brand.name} two-factor authentication code is:</p><h2 style="letter-spacing:0.2em;">${code}</h2><p>This code expires in 10 minutes. Do not share it with anyone.</p>`,
    });
    console.debug('[mail] OTP email accepted by SMTP server. messageId:', (info as { messageId?: string }).messageId);
  } catch (err) {
    console.error('[mail] SMTP error sending OTP to', to, ':', err);
    throw err;
  }
}

export async function sendGroupInvite(to: string, groupName: string, inviteUrl: string, inviterName?: string, brand: BrandProfile = TASKIT_BRAND): Promise<void> {
  const transporter = await getTransporter();

  if (!transporter) {
    console.warn('[mail] SMTP not configured or disabled — group invite not emailed');
    console.info(`[mail] Group invite for ${to} to join "${groupName}": ${inviteUrl}`);
    return;
  }
  const settings = db.prepare('SELECT from_addr FROM smtp_settings WHERE id = 1').get() as { from_addr: string } | undefined;
  const from = brandedFrom(settings?.from_addr || DEFAULT_FROM, brand);

  // Plain-text label for subject/text body; HTML-escaped label for the HTML body.
  // sanitizeHeaderValue strips CR/LF to prevent email header injection in the subject line.
  const safeInviterName = inviterName ? sanitizeHeaderValue(inviterName) : undefined;
  const safeGroupName = sanitizeHeaderValue(groupName);
  const inviterLabel = safeInviterName ? `${safeInviterName} has` : 'You have been';
  const htmlInviterLabel = safeInviterName ? `${escHtml(safeInviterName)} has` : 'You have been';
  const subject = `${inviterLabel} invited you to join "${safeGroupName}" on ${brand.name}`;
  const intro = `${htmlInviterLabel} invited you to join the group <strong>${escHtml(safeGroupName)}</strong> on ${brand.name}.`;
  const body = `Click the link below to accept the invitation and join the group (link expires in 7 days):`;

  await sendTaskItMail(transporter, {
    from,
    to,
    subject,
    text: `${inviterLabel} invited you to join "${safeGroupName}" on ${brand.name}.\n\n${body}\n\n${inviteUrl}\n\nIf you did not expect this invitation, you can safely ignore this email.`,
    html: `<p>${intro}</p><p>${body}</p><p><a href="${escHtml(inviteUrl)}">${escHtml(inviteUrl)}</a></p><p>If you did not expect this invitation, you can safely ignore this email.</p>`,
  });
}

export async function sendPasswordReset(to: string, token: string, baseUrl: string, brand: BrandProfile = TASKIT_BRAND): Promise<void> {
  const transporter = await getTransporter();
  const link = `${baseUrl}?resetToken=${token}`;

  if (!transporter) {
    console.warn('[mail] SMTP not configured or disabled — password reset link not emailed');
    console.info(`[mail] Password reset link for ${to}: ${link}`);
    return;
  }
  const settings = db.prepare('SELECT from_addr FROM smtp_settings WHERE id = 1').get() as { from_addr: string } | undefined;
  const from = brandedFrom(settings?.from_addr || DEFAULT_FROM, brand);

  await sendTaskItMail(transporter, {
    from,
    to,
    subject: `Reset your ${brand.name} password`,
    text: `Click the link below to reset your ${brand.name} password (expires in 15 minutes):\n\n${link}\n\nIf you did not request a password reset, you can safely ignore this email.`,
    html: `<p>Click the link below to reset your ${brand.name} password (expires in 15 minutes):</p><p><a href="${escHtml(link)}">${escHtml(link)}</a></p><p>If you did not request a password reset, you can safely ignore this email.</p>`,
  });
}

export async function sendTaskReminder(to: string, task: { title: string; due_date: number }, reminderLabel?: string, brand: BrandProfile = TASKIT_BRAND): Promise<void> {
  const transporter = await getTransporter();
  if (!transporter) {
    console.warn('[mail] SMTP not configured or disabled — skipping task reminder email');
    console.info(`[mail] Task reminder for ${to}: "${task.title}" due ${new Date(task.due_date).toLocaleString()} (label: ${reminderLabel ?? 'upcoming'})`);
    return;
  }
  const settings = db.prepare('SELECT from_addr FROM smtp_settings WHERE id = 1').get() as { from_addr: string } | undefined;
  const from = brandedFrom(settings?.from_addr || DEFAULT_FROM, brand);
  const dueStr = new Date(task.due_date).toLocaleString();
  const isOverdue = task.due_date < Date.now();
  // sanitizeHeaderValue strips CR/LF to prevent email header injection in the subject line.
  const safeTitle = sanitizeHeaderValue(task.title);
  const safeLabel = sanitizeHeaderValue(reminderLabel ?? 'upcoming');
  const subject = isOverdue
    ? `Overdue: "${safeTitle}" was due on ${dueStr}`
    : `Reminder (${safeLabel}): "${safeTitle}" is due soon`;
  const bodyText = isOverdue
    ? `The task "${task.title}" was due on ${dueStr} and has not been completed.`
    : `This is a reminder that the task "${task.title}" is due on ${dueStr}.`;
  const bodyHtml = isOverdue
    ? `<p>The task <strong>${escHtml(task.title)}</strong> was due on <strong>${escHtml(dueStr)}</strong> and has not been completed.</p>`
    : `<p>This is a reminder that the task <strong>${escHtml(task.title)}</strong> is due on <strong>${escHtml(dueStr)}</strong>.</p>`;
  await sendTaskItMail(transporter, { from, to, subject, text: bodyText, html: bodyHtml });
}

export async function sendPromotionalEmail(to: string, subject: string, message: string, optOutUrl: string, privacyUrl: string, brand: BrandProfile = TASKIT_BRAND): Promise<void> {
  const transporter = await getTransporter();
  const safeSubject = sanitizeHeaderValue(subject || `${brand.name}`);
  const body = message.trim();
  const footerText = [
    `You are receiving this because promotional emails are enabled for your ${brand.name} account.`,
    `Opt out: ${optOutUrl}`,
    `Privacy Policy: ${privacyUrl}`,
  ].join('\n');

  if (!transporter) {
    console.warn('[mail] SMTP not configured or disabled — promotional email not sent');
    console.info(`[mail] Promotional email for ${to}: ${safeSubject}\n\n${body}\n\n${footerText}`);
    return;
  }

  const settings = db.prepare('SELECT from_addr FROM smtp_settings WHERE id = 1').get() as { from_addr: string } | undefined;
  const from = brandedFrom(settings?.from_addr || DEFAULT_FROM, brand);
  const htmlBody = body
    ? body.split(/\n{2,}/).map(p => `<p>${escHtml(p).replace(/\n/g, '<br>')}</p>`).join('')
    : '<p></p>';

  await sendTaskItMail(transporter, {
    from,
    to,
    subject: safeSubject,
    text: `${body}\n\n--\n${footerText}`,
    html: `${htmlBody}<hr><p style="font-size:12px;color:#6b7280">You are receiving this because promotional emails are enabled for your ${brand.name} account.<br><a href="${escHtml(optOutUrl)}">Opt out of promotional emails</a> &middot; <a href="${escHtml(privacyUrl)}">Privacy Policy</a></p>`,
  });
}
