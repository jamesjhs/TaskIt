const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const start = html.indexOf('function resetRegistrationTurnstile()');
const source = html.slice(start, html.indexOf('function storeAuth(data)', start));

async function main() {
  for (const widget of ['none', 'ready', 'stale']) {
    for (const fails of [false, true]) {
      const notifications = [], tabs = [], resets = [], registrations = [];
      let formResets = 0, initializations = 0;
      const fields = {
        regPassword: { value: 'test-password-123' }, regConfirmPassword: { value: 'test-password-123' },
        regEmail: { value: 'new@example.test' }, regUsername: { value: 'new-user' }, regLocale: { value: 'en-GB' },
        registerSubmitBtn: { disabled: false },
        registerForm: { reset() { formResets++; } },
      };
      const context = vm.createContext({
        getPendingReferral: () => undefined,
        console: { debug() {}, error() {}, warn() {} }, document: { getElementById: id => fields[id] },
        _turnstileReady: true, _turnstileWidgetId: widget === 'none' ? null : 'registration-widget',
        _turnstileEnabled: widget !== 'none', _registrationInFlight: false,
        window: { turnstile: {
          getResponse: id => { assert.equal(id, 'registration-widget'); return 'challenge-token'; },
          reset(id) {
            resets.push(id);
            assert.equal(id, 'registration-widget', 'An unscoped reset must never be called');
            if (widget === 'stale') throw Error('[Cloudflare Turnstile] Nothing to reset found for provided container.');
          },
        } },
        initTurnstile() { initializations++; },
        api: async (method, url, body) => {
          assert.equal(method, 'POST'); assert.equal(url, '/auth/register');
          registrations.push(body);
          if (fails) throw Error('Email or username already in use');
          return { message: 'Registration successful. Check your email.' };
        },
        toast: (message, type) => notifications.push({ message, type }), showTab: tab => tabs.push(tab),
      });
      vm.runInContext(source, context);
      await context.handleRegister({ preventDefault() {} });
      assert.equal(registrations.length, 1, 'Registration must be submitted only once');
      assert.equal(registrations[0].turnstileToken, widget === 'none' ? '' : 'challenge-token');
      assert.equal(notifications.length, 1, 'Cleanup must not add a false registration error');
      assert.equal(fields.registerSubmitBtn.disabled, false);
      if (!fails) {
        assert.equal(notifications[0].type, 'info');
        assert.equal(formResets, 1);
        assert.deepEqual(tabs, ['login']);
        assert.deepEqual(resets, [], 'A successful registration needs no widget reset');
      } else {
        assert.equal(notifications[0].message, 'Email or username already in use');
        assert.equal(notifications[0].type, 'error');
        assert.equal(formResets, 0);
        assert.deepEqual(tabs, []);
        assert.equal(resets.length, widget === 'none' ? 0 : 1);
        assert.equal(initializations, widget === 'stale' ? 1 : 0);
        if (widget === 'stale') assert.equal(context._turnstileWidgetId, null);
      }
    }
  }
  const messages = [];
  let posts = 0;
  let release;
  const fields = { regPassword: { value: 'test-password-123' }, regConfirmPassword: { value: 'test-password-123' },
    regUsername: { value: 'new' }, regEmail: { value: 'new@example.test' }, regLocale: { value: 'en-GB' },
    registerSubmitBtn: { disabled: false }, registerForm: { reset() {} } };
  const pending = vm.createContext({
    getPendingReferral: () => undefined,
    _registrationInFlight: false, _turnstileEnabled: true, _turnstileReady: true, _turnstileWidgetId: 'widget',
    document: { getElementById: id => fields[id] }, console: { debug() {}, error() {}, warn() {} },
    window: { turnstile: { getResponse: () => '', reset() {} } },
    toast: message => messages.push(message), initTurnstile() {}, showTab() {},
    api: async () => { posts++; await new Promise(resolve => { release = resolve; }); return { message: 'Success' }; },
  });
  vm.runInContext(source, pending);
  await pending.handleRegister({ preventDefault() {} });
  assert.equal(posts, 0, 'An unfinished challenge must not reach registration');
  assert.match(messages.pop(), /complete the security check/);
  pending._turnstileEnabled = null;
  await pending.handleRegister({ preventDefault() {} });
  assert.equal(posts, 0, 'Unknown CAPTCHA configuration must not be treated as disabled');
  pending._turnstileEnabled = true;
  pending.window.turnstile.getResponse = () => 'fresh-token';
  const first = pending.handleRegister({ preventDefault() {} });
  await pending.handleRegister({ preventDefault() {} });
  assert.equal(posts, 1, 'Repeated clicks must not redeem a token twice');
  assert.equal(fields.registerSubmitBtn.disabled, true);
  release(); await first;
  assert.equal(fields.registerSubmitBtn.disabled, false);

  let settings = { enabled: true, site_key: 'saved-site-key' };
  let renders = 0, removes = 0, fetches = 0, resets = 0, options;
  let settingsUnavailable = false;
  const nodes = { turnstileStatus: { textContent: '' }, turnstileContainer: { style: {} } };
  const init = vm.createContext({
    _turnstileInitPromise: null, _turnstileEnabled: null, _turnstileSiteKey: '', _turnstileReady: false,
    _turnstileInitPending: false, _turnstileWidgetId: null,
    console: { debug() {}, error() {}, warn() {} },
    document: { getElementById: id => nodes[id], querySelector: () => ({ setAttribute() {} }) },
    fetch: async () => { fetches++; if (settingsUnavailable) throw Error('Settings unavailable'); return { ok: true, json: async () => settings }; },
    window: { turnstile: { render(_container, config) { renders++; options = config; return 'rendered-widget'; },
      remove() { removes++; }, reset() { resets++; } } },
  });
  const initStart = html.indexOf('async function initTurnstile()');
  vm.runInContext(html.slice(initStart, html.indexOf('async function handleRegister(e)', initStart)), init);
  await init.initTurnstile();
  assert.equal(init._turnstileEnabled, true);
  assert.equal(init._turnstileInitPending, true);
  assert.equal(renders, 0, 'Settings can load before the SDK without allowing tokenless signup');
  init._turnstileReady = true;
  await init.initTurnstile();
  assert.equal(renders, 1);
  assert.equal(options.action, 'signup');
  const beforeFetch = fetches;
  await Promise.all([init.initTurnstile(), init.initTurnstile()]);
  assert.equal(fetches, beforeFetch + 1, 'Concurrent initializations must share a request');
  assert.equal(renders, 1, 'Reopening Register must not destroy a solved widget');
  options['expired-callback']();
  assert.equal(resets, 1, 'Expired tokens must reset the challenge');
  settings = { enabled: false, site_key: '' };
  await init.initTurnstile();
  assert.equal(init._turnstileEnabled, false);
  assert.equal(init._turnstileWidgetId, null);
  assert.equal(removes, 1);
  settingsUnavailable = true;
  await init.initTurnstile();
  assert.equal(init._turnstileEnabled, null, 'A settings outage must not silently disable CAPTCHA');
  assert.match(nodes.turnstileStatus.textContent, /unavailable/);
  console.log('Registration success/failure passed with absent, rendered, and stale Turnstile widgets; no unscoped resets or false errors.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
