// Public authentication only. Application features are served after verification.
(() => {
  const form = document.getElementById('accessForm');
  const message = document.getElementById('message');
  const submit = document.getElementById('submit');
  const params = new URLSearchParams(location.search);
  let mode = 'login', sessionId = '', resetToken = params.get('resetToken');
  let captchaToken = '', captchaWidget, captchaRequired = false, captchaReady = false;
  let busy = false;
  const labels = { login: 'Sign in', register: 'Create account', magic: 'Send sign-in link', forgot: 'Send password reset link', reset: 'Reset password', otp: 'Verify code' };

  function updateSubmit() { submit.disabled = busy || (mode === 'register' && (!captchaReady || (captchaRequired && !captchaToken))); }
  async function request(path, body, token, method = body === undefined ? 'GET' : 'POST') {
    const response = await fetch('/api/auth/' + path, {
      method, cache: 'no-store', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = response.status === 204 ? {} : await response.json();
    if (!response.ok) throw new Error(data.error || 'Unable to complete this request.');
    return data;
  }

  function show(next) {
    mode = next;
    document.getElementById('heading').textContent = labels[mode];
    submit.textContent = labels[mode];
    for (const [field, visible] of Object.entries({ username: mode === 'register', email: !['otp', 'reset'].includes(mode), password: ['login', 'register', 'reset'].includes(mode), confirm: mode === 'reset', otp: mode === 'otp' })) {
      document.getElementById(field + 'Field').hidden = !visible;
      const input = field === 'otp' ? form.elements.code : form.elements[field];
      input.disabled = !visible;
      input.required = visible;
    }
    form.elements.password.autocomplete = mode === 'login' ? 'current-password' : 'new-password';
    form.elements.password.minLength = ['register', 'reset'].includes(mode) ? 8 : 0;
    document.getElementById('captcha').hidden = mode !== 'register';
    document.getElementById('captchaStatus').hidden = mode !== 'register';
    if (mode === 'register' && !captchaReady) prepareCaptcha();
    updateSubmit();
  }

  async function prepareCaptcha() {
    const status = document.getElementById('captchaStatus');
    status.textContent = 'Loading security check…';
    try {
      const settings = await request('turnstile');
      captchaRequired = settings.enabled;
      if (captchaRequired) {
        if (!settings.site_key) throw new Error('The security check is unavailable. Please try again later.');
        // Load the CAPTCHA only when registration requires it.
        await new Promise((resolve, reject) => {
          window.onAuthCaptchaLoad = resolve;
          const loader = document.createElement('script');
          loader.setAttribute('src', 'https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onAuthCaptchaLoad&render=explicit');
          loader.onerror = () => reject(new Error('Unable to load the security check. Please reload to retry.'));
          document.head.append(loader);
        });
        captchaWidget = window.turnstile.render('#captcha', {
          sitekey: settings.site_key,
          callback: value => { captchaToken = value; updateSubmit(); },
          'expired-callback': () => { captchaToken = ''; updateSubmit(); },
          'error-callback': () => { captchaToken = ''; status.textContent = 'Security check failed. Please reload to retry.'; updateSubmit(); },
        });
      }
      captchaReady = true;
      status.textContent = '';
      updateSubmit();
    } catch (error) { status.textContent = error.message; }
  }

  async function enter(data) {
    await request('asset-session', {}, data.token);
    localStorage.setItem('taskitToken', data.token);
    localStorage.setItem('taskitUser', JSON.stringify(data.user));
    if (data.expiresAt) localStorage.setItem('taskitTokenExpiresAt', String(data.expiresAt));
    else localStorage.removeItem('taskitTokenExpiresAt');
    for (const key of ['taskitToken', 'taskitUser', 'taskitTokenExpiresAt']) sessionStorage.removeItem(key);
    const next = new URLSearchParams(params);
    for (const key of ['auth', 'token', 'resetToken']) next.delete(key);
    location.replace('/app' + (next.size ? '?' + next.toString() : ''));
  }

  document.querySelectorAll('[data-mode]').forEach(button => button.addEventListener('click', () => {
    if (busy) return;
    message.textContent = '';
    show(button.dataset.mode);
  }));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    busy = true; updateSubmit(); message.textContent = '';
    try {
      const email = form.elements.email.value.trim();
      const password = form.elements.password.value;
      if (mode === 'login' || mode === 'otp') {
        const data = mode === 'login' ? await request('login', { email, password })
          : await request('verify-otp', { sessionId, code: form.elements.code.value.trim() });
        if (data.status === 'otp_required') {
          sessionId = data.sessionId; show('otp'); message.textContent = 'Enter the verification code sent to your email.';
        } else { await enter(data); }
      } else if (mode === 'register') {
        const saved = JSON.parse(localStorage.getItem('taskitPendingReferral') || 'null');
        const data = await request('register', { email, password, username: form.elements.username.value.trim(), locale: 'en-GB', turnstileToken: captchaToken, referral: saved?.code });
        localStorage.removeItem('taskitPendingReferral');
        form.reset(); show('login'); message.textContent = data.message;
      } else if (mode === 'reset') {
        if (password !== form.elements.confirm.value) throw new Error('Passwords do not match.');
        const data = await request('reset-password', { token: resetToken, newPassword: password });
        resetToken = ''; form.reset(); show('login'); message.textContent = data.message;
      } else {
        const data = await request(mode === 'magic' ? 'magic-link' : 'forgot-password', { email });
        message.textContent = data.message;
      }
    } catch (error) { message.textContent = error.message; }
    finally {
      busy = false;
      if (captchaWidget !== undefined) { captchaToken = ''; window.turnstile.reset(captchaWidget); }
      updateSubmit();
    }
  });

  async function boot() {
    // Remove legacy caches before an installed worker can disclose old shells.
    if ('caches' in window) await Promise.all((await caches.keys()).map(key => caches.delete(key)));
    if ('serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map(registration => registration.update().catch(() => {})));
    }
    const referral = params.get('referral');
    if (referral && /^[a-z]{2,8}-[a-z]{2,8}-[a-z]{2,8}$/.test(referral)) localStorage.setItem('taskitPendingReferral', JSON.stringify({ code: referral }));
    for (const [param, key] of [['invite', 'pendingInvite'], ['friend', 'pendingFriendInvite']]) {
      if (params.get(param)) sessionStorage.setItem(key, params.get(param));
    }
    if (resetToken) { history.replaceState(null, '', location.pathname); show('reset'); return; }
    if (params.get('token')) {
      const magicToken = params.get('token');
      history.replaceState(null, '', location.pathname);
      try { await enter(await request('magic-link/verify?token=' + encodeURIComponent(magicToken))); }
      catch (error) { message.textContent = error.message; }
      return;
    }
    // Upgrade existing bearer-token sessions without sending app source first.
    const stored = localStorage.getItem('taskitToken') || sessionStorage.getItem('taskitToken');
    const user = localStorage.getItem('taskitUser') || sessionStorage.getItem('taskitUser');
    if (stored && user) {
      try { await enter({ token: stored, user: JSON.parse(user), expiresAt: localStorage.getItem('taskitTokenExpiresAt') || sessionStorage.getItem('taskitTokenExpiresAt') }); return; }
      catch { for (const storage of [localStorage, sessionStorage]) for (const key of ['taskitToken', 'taskitUser', 'taskitTokenExpiresAt']) storage.removeItem(key); }
    }
  }
  show(resetToken ? 'reset' : params.get('auth') === 'register' || params.has('referral') ? 'register' : 'login');
  boot().catch(error => { message.textContent = error.message; });
})();
