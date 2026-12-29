const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('public/js/auth.js', 'utf8');
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); };
function setup(search = '', replies = {}, saved = {}, sdk = {}) {
  const nodes = new Map(), requests = [], navigations = [], scripts = [], widgets = [], resets = [];
  function node(id) {
    if (!nodes.has(id)) nodes.set(id, { hidden: false, disabled: false, value: '', listeners: {},
      setAttribute(name, value) { this[name] = value; },
      focus() { this.focused = true; },
      addEventListener(name, callback) { this.listeners[name] = callback; } });
    return nodes.get(id);
  }
  const form = node('accessForm');
  form.elements = Object.fromEntries(['username', 'email', 'password', 'confirm', 'code'].map(id => [id, node(id)]));
  form.reset = () => { Object.values(form.elements).forEach(input => { input.value = ''; }); };
  const buttons = ['login', 'register', 'magic', 'forgot'].map(mode => ({ ...node(mode + 'Button'), dataset: { mode } }));
  const storage = initial => { const entries = new Map(Object.entries(initial)); return {
    getItem: key => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, String(value)), removeItem: key => entries.delete(key),
  }; };
  const context = vm.createContext({ URLSearchParams, JSON, Promise, setTimeout, clearTimeout,
    document: { getElementById: node, querySelector: () => ({ textContent: 'TaskIt!' }), querySelectorAll: () => buttons,
      createElement: () => ({ setAttribute() {}, remove() {} }),
      head: { append(loader) {
        scripts.push(loader);
        if (sdk.pending) return;
        queueMicrotask(() => {
          if (sdk.failed) { loader.onerror(); return; }
          context.window.turnstile = {
            render(selector, options) { widgets.push({ selector, options }); return 'auth-widget'; },
            reset(id) { resets.push(id); },
          };
          context.window.onAuthCaptchaLoad();
        });
      } },
    },
    location: { search, pathname: '/app', replace: value => navigations.push(value) },
    history: { replaceState() {} }, window: { matchMedia: () => ({ matches: !!sdk.mobile }) }, navigator: {},
    localStorage: storage(saved), sessionStorage: storage({}),
    fetch: async (url, options) => {
      requests.push({ url, ...options, body: options.body ? JSON.parse(options.body) : undefined });
      const reply = replies[url] || { enabled: false };
      const data = typeof reply === 'function' ? await reply(options) : reply;
      return { ok: !data.error, status: data.statusCode || 200, json: async () => data };
    },
  });
  vm.runInContext(source, context);
  return { context, nodes, requests, navigations, form, scripts, widgets, resets,
    mode: name => buttons.find(button => button.dataset.mode === name).listeners.click(),
    submit: () => form.listeners.submit({ preventDefault() {} }),
  };
}
const session = { token: 'verified-token', user: { id: 'alice' }, expiresAt: Date.now() + 60000 };
async function main() {
  const login = setup('?task=shared-task', {
    '/api/auth/login': { status: 'otp_required', sessionId: 'otp-challenge' },
    '/api/auth/verify-otp': session,
  });
  await settle();
  login.form.elements.email.value = 'alice@example.test'; login.form.elements.password.value = 'password';
  await login.submit();
  assert.equal(login.nodes.get('otpField').hidden, false);
  assert.equal(login.nodes.get('heading').focused, true, 'Move focus to the verification step');
  assert.equal(login.requests.some(request => request.url.endsWith('asset-session')), false, 'OTP challenge cannot load the application');
  login.form.elements.code.value = '123456'; await login.submit();
  const bridge = login.requests.find(request => request.url.endsWith('asset-session'));
  assert.equal(bridge.headers.Authorization, 'Bearer verified-token');
  assert.equal(login.context.localStorage.getItem('taskitToken'), session.token);
  assert.equal(login.navigations[0], '/app?task=shared-task');

  const rejected = setup('', { '/api/auth/login': { error: 'Incorrect password' } });
  await settle(); await rejected.submit();
  assert.equal(rejected.navigations.length, 0);
  assert.equal(rejected.nodes.get('message').textContent, 'Incorrect password');
  assert.equal(rejected.nodes.get('submit').disabled, false);
  assert.equal(rejected.form['aria-busy'], 'false');
  rejected.mode('register');
  await settle();
  assert.equal(rejected.context.document.querySelectorAll().find(button => button.dataset.mode === 'register')['aria-pressed'], 'true');
  assert.equal(rejected.nodes.get('passwordHelp').hidden, false);
  assert.equal(rejected.context.document.title, 'Create account | TaskIt!');

  const register = setup('?auth=register&referral=one-two-three', { '/api/auth/register': { message: 'Check your email' } });
  await settle();
  register.form.elements.username.value = 'alice'; register.form.elements.email.value = 'alice@example.test'; register.form.elements.password.value = 'password';
  await register.submit();
  assert.equal(register.requests.find(request => request.url.endsWith('/register')).body.referral, 'one-two-three');
  assert.equal(register.navigations.length, 0, 'Registration alone does not authorize application code');
  assert.equal(register.context.localStorage.getItem('taskitPendingReferral'), null);

  const magic = setup('?token=email-token&invite=group-token', { '/api/auth/magic-link/verify?token=email-token': session });
  await settle();
  assert.equal(magic.navigations[0], '/app?invite=group-token');
  assert.equal(magic.context.sessionStorage.getItem('pendingInvite'), 'group-token');
  const reset = setup('?resetToken=reset-token', { '/api/auth/reset-password': { message: 'Password changed' } });
  await settle(); reset.form.elements.password.value = 'new-password'; reset.form.elements.confirm.value = 'new-password';
  await reset.submit();
  assert.equal(reset.requests.at(-1).body.token, 'reset-token');
  assert.equal(reset.navigations.length, 0);
  const captcha = setup('?auth=register', { '/api/auth/turnstile': { enabled: true, site_key: '' } });
  await settle(); assert.equal(captcha.nodes.get('submit').disabled, true, 'Unavailable CAPTCHA must block registration');
  for (const [search, mode, endpoint] of [
    ['', 'login', 'login'], ['?auth=register', 'register', 'register'], ['?resetToken=reset-token', 'reset', 'reset-password'],
    ['', 'forgot', 'forgot-password'], ['', 'magic', 'magic-link'],
  ]) {
    const page = setup(search, {
      '/api/auth/turnstile': { enabled: true, site_key: 'site-key' },
      ['/api/auth/' + endpoint]: { error: 'Test request rejected' },
    }, {}, { mobile: mode === 'reset' });
    if (['forgot', 'magic'].includes(mode)) page.mode(mode);
    await settle();
    assert.equal(page.scripts.length, 1, mode + ': load the SDK once');
    assert.equal(page.widgets.length, 1, mode + ': render one shared widget');
    assert.equal(page.widgets[0].options.size, mode === 'reset' ? 'compact' : 'normal');
    assert.equal(page.nodes.get('captcha').hidden, false, mode + ': show the widget');
    assert.equal(page.nodes.get('submit').disabled, true, mode + ': wait for a solved challenge');
    await page.submit();
    assert.equal(page.requests.filter(request => request.url.endsWith('/' + endpoint)).length, 0);
    page.form.elements.password.value = 'new-password'; page.form.elements.confirm.value = 'new-password';
    page.widgets[0].options.callback('solved-' + mode);
    assert.equal(page.nodes.get('submit').disabled, false);
    await page.submit();
    assert.equal(page.requests.find(request => request.url.endsWith('/' + endpoint)).body.turnstileToken, 'solved-' + mode);
    assert.deepEqual(page.resets, ['auth-widget'], mode + ': reset the consumed token');
    assert.equal(page.nodes.get('submit').disabled, true);
    page.widgets[0].options.callback('fresh-token');
    page.widgets[0].options['expired-callback']();
    assert.equal(page.nodes.get('submit').disabled, true, mode + ': expired tokens block submission');
    assert.equal(page.resets.length, 2, mode + ': expired challenges restart');
  }
  for (const search of ['', '?resetToken=reset-token', '?auth=register']) {
    const failed = setup(search, { '/api/auth/turnstile': { enabled: true, site_key: 'site-key' } }, {}, { failed: true });
    await settle();
    assert.equal(failed.nodes.get('submit').disabled, true);
    assert.match(failed.nodes.get('captchaStatus').textContent, /Unable to load/);
  }
  const securedOtp = setup('', {
    '/api/auth/turnstile': { enabled: true, site_key: 'site-key' },
    '/api/auth/login': { status: 'otp_required', sessionId: 'otp-challenge' },
    '/api/auth/verify-otp': session,
  });
  await settle();
  securedOtp.widgets[0].options.callback('login-challenge');
  await securedOtp.submit();
  assert.equal(securedOtp.nodes.get('otpField').hidden, false);
  assert.equal(securedOtp.nodes.get('captcha').hidden, false);
  assert.equal(securedOtp.nodes.get('submit').disabled, true, 'OTP needs a fresh single-use token');
  securedOtp.widgets[0].options.callback('otp-challenge');
  securedOtp.form.elements.code.value = '123456';
  await securedOtp.submit();
  assert.equal(securedOtp.requests.find(request => request.url.endsWith('/verify-otp')).body.turnstileToken, 'otp-challenge');
  assert.equal(securedOtp.widgets.length, 1);

  const pending = setup('', { '/api/auth/turnstile': { enabled: true, site_key: 'site-key' } }, {}, { pending: true });
  await settle();
  pending.mode('register'); pending.mode('forgot'); pending.mode('login');
  await settle();
  assert.equal(pending.scripts.length, 1, 'Switching forms while the SDK loads must not duplicate scripts');
  assert.equal(pending.requests.length, 1, 'Share the settings request while loading');
  pending.scripts[0].onerror();
  await settle();
  const alexaId = 'a'.repeat(64);
  const alexa = setup('?alexa=' + alexaId, { '/api/auth/login': session });
  await settle(); await alexa.submit();
  assert.equal(alexa.navigations.at(-1), '/alexa/link?request=' + alexaId, 'Sign-in returns to the Alexa consent page');
  assert.equal(alexa.context.sessionStorage.getItem('taskwhackAlexaLink'), null);
  const alexaManage = setup('?alexa=manage', { '/api/auth/login': session });
  await settle(); await alexaManage.submit();
  assert.equal(alexaManage.navigations.at(-1), '/alexa/link');
  const unsafeAlexa = setup('?alexa=https://attacker.test', { '/api/auth/login': session });
  await settle(); await unsafeAlexa.submit();
  assert.ok(unsafeAlexa.navigations.at(-1).startsWith('/app'), 'Arbitrary Alexa return URLs cannot redirect off-site');
  console.log('Public account flows, shared Turnstile loading, token submission, expiry, failure recovery and OTP refresh passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
