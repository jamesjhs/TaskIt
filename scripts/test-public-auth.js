const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('public/js/auth.js', 'utf8');
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); };
function setup(search = '', replies = {}, saved = {}) {
  const nodes = new Map(), requests = [], navigations = [];
  function node(id) {
    if (!nodes.has(id)) nodes.set(id, { hidden: false, disabled: false, value: '', listeners: {},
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
  const context = vm.createContext({ URLSearchParams, JSON, Promise,
    document: { getElementById: node, querySelectorAll: () => buttons },
    location: { search, pathname: '/app', replace: value => navigations.push(value) },
    history: { replaceState() {} }, window: {}, navigator: {},
    localStorage: storage(saved), sessionStorage: storage({}),
    fetch: async (url, options) => {
      requests.push({ url, ...options, body: options.body ? JSON.parse(options.body) : undefined });
      const reply = replies[url] || { enabled: false };
      const data = typeof reply === 'function' ? await reply(options) : reply;
      return { ok: !data.error, status: data.statusCode || 200, json: async () => data };
    },
  });
  vm.runInContext(source, context);
  return { context, nodes, requests, navigations, form,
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
  console.log('Public sign-in: OTP boundary, failure recovery, referral registration, email links, password resets and CAPTCHA failure passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
