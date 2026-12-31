import db from '../db';

export interface AlexaConfig {
  enabled: boolean; skillId: string; clientId: string; clientSecret: string;
  amazonClientId: string; amazonClientSecret: string; redirectUris: string[]; updatedAt: number;
}

export function alexaConfig(): AlexaConfig {
  const row = db.prepare('SELECT * FROM alexa_settings WHERE id = 1').get() as {
    amazon_client_id: string; amazon_client_secret: string; enabled: number; skill_id: string; client_id: string; client_secret: string; redirect_uris: string; updated_at: number;
  };
  let uris: unknown;
  try { uris = JSON.parse(row.redirect_uris); } catch { uris = []; }
  return { enabled: row.enabled === 1, skillId: row.skill_id, clientId: row.client_id,
    clientSecret: row.client_secret, amazonClientId: row.amazon_client_id, amazonClientSecret: row.amazon_client_secret, redirectUris: Array.isArray(uris) ? uris : [], updatedAt: row.updated_at };
}

function validRedirectUri(uri: unknown): uri is string {
  if (typeof uri !== 'string' || uri.length > 2048 || uri.trim() !== uri || /\s/.test(uri)) return false;
  try {
    const parsed = new URL(uri);
    return parsed.protocol === 'https:' && !!parsed.hostname && !parsed.username && !parsed.password && !parsed.hash && !parsed.search;
  } catch { return false; }
}

function configurationError(config: AlexaConfig): string | undefined {
  if (config.skillId && !/^amzn1\.ask\.skill\.[A-Za-z0-9-]{1,200}$/.test(config.skillId)) return 'Enter a valid Alexa skill ID beginning with amzn1.ask.skill.';
  if (config.clientId && !/^[A-Za-z0-9._-]{1,128}$/.test(config.clientId)) return 'Client ID must use 1–128 letters, numbers, dots, hyphens or underscores.';
  if (config.clientSecret && (config.clientSecret.length < 32 || config.clientSecret.length > 512 || /\s/.test(config.clientSecret))) return 'Client secret must contain 32–512 characters without whitespace. Use Generate secret for a new value.';
  if (config.redirectUris.length > 10 || !config.redirectUris.every(validRedirectUri)) return 'Enter up to ten exact HTTPS Alexa redirect URLs without credentials, query strings or fragments.';
  if (config.enabled && (!config.skillId || !config.clientId || !config.clientSecret || !config.redirectUris.length)) return 'Skill ID, client ID, client secret and at least one redirect URL are required to enable Alexa.';
}

export function alexaConfigured(config = alexaConfig()): boolean {
  return config.enabled && !configurationError(config);
}

export function publicAlexaSettings() {
  const config = alexaConfig();
  return { enabled: config.enabled, skillId: config.skillId, clientId: config.clientId,
    redirectUris: config.redirectUris, amazonClientId: config.amazonClientId, amazonClientSecretConfigured: !!config.amazonClientSecret, clientSecretConfigured: !!config.clientSecret,
    configured: alexaConfigured(config), updatedAt: config.updatedAt };
}

// A blank/omitted secret preserves the stored secret. Routine settings reads
// omit it; a separate admin-only endpoint supports explicit reveal.
export function saveAlexaSettings(input: unknown): ReturnType<typeof publicAlexaSettings> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Alexa settings must be an object.');
  const body = input as Record<string, unknown>;
  const current = alexaConfig(), next = { ...current };
  if (body.enabled !== undefined) {
    if (typeof body.enabled !== 'boolean') throw new Error('Enabled must be true or false.');
    next.enabled = body.enabled;
  }
  for (const key of ['skillId', 'clientId', 'clientSecret', 'amazonClientId', 'amazonClientSecret'] as const) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== 'string') throw new Error(`${key} must be a string.`);
    const value = body[key].trim();
    if (!['clientSecret','amazonClientSecret'].includes(key) || value) next[key] = value;
  }
  if (body.redirectUris !== undefined) {
    if (!Array.isArray(body.redirectUris) || body.redirectUris.length > 10 || !body.redirectUris.every(uri => typeof uri === 'string')) {
      throw new Error('Redirect URLs must be an array of up to ten HTTPS URLs.');
    }
    next.redirectUris = [...new Set(body.redirectUris.map(uri => uri.trim()))];
  }
  if (next.amazonClientId.length > 512 || next.amazonClientSecret.length > 2048 || /\s/.test(next.amazonClientId + next.amazonClientSecret)) throw new Error('Amazon credentials must have no whitespace and fit their length limits.');
  const error = configurationError(next);
  if (error) throw new Error(error);
  db.transaction(() => {
    const identityChanged = current.skillId !== next.skillId || current.clientId !== next.clientId;
    const amazonChanged = current.amazonClientId !== next.amazonClientId || current.amazonClientSecret !== next.amazonClientSecret;
    if (identityChanged || amazonChanged) {
      db.prepare('DELETE FROM alexa_amazon_credentials').run();
      db.prepare("UPDATE alexa_reminder_links SET enabled=0,future=0,status='manual_cleanup',reason='Alexa configuration changed; remove reminders in the Alexa app.',version=version+1").run();
    }
    const redirectsChanged = JSON.stringify(current.redirectUris) !== JSON.stringify(next.redirectUris);
    if (identityChanged || redirectsChanged) {
      db.prepare('DELETE FROM alexa_link_requests').run();
      db.prepare('DELETE FROM alexa_oauth_codes').run();
    }
    if (identityChanged) {
      db.prepare('DELETE FROM alexa_oauth_grants').run();
      db.prepare('DELETE FROM alexa_requests').run();
      db.prepare('DELETE FROM alexa_dialogues').run();
    }
    db.prepare(`UPDATE alexa_settings SET enabled = ?, skill_id = ?, client_id = ?, client_secret = ?,
      redirect_uris = ?, updated_at = ?, amazon_client_id = ?, amazon_client_secret = ? WHERE id = 1`).run(next.enabled ? 1 : 0, next.skillId, next.clientId,
      next.clientSecret, JSON.stringify(next.redirectUris), Date.now(), next.amazonClientId, next.amazonClientSecret);
  })();
  return publicAlexaSettings();
}
