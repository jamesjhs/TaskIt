// Verify Turnstile CAPTCHA token with Cloudflare
export async function verifyTurnstileToken(token: unknown, secret: string, hostname: string | null): Promise<{ success: boolean; errorCodes: string[] }> {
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

