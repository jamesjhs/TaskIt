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
        registerForm: { reset() { formResets++; } },
      };
      const context = vm.createContext({
        console: { debug() {}, error() {}, warn() {} }, document: { getElementById: id => fields[id] },
        _turnstileReady: true, _turnstileWidgetId: widget === 'none' ? null : 'registration-widget',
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
  console.log('Registration success/failure passed with absent, rendered, and stale Turnstile widgets; no unscoped resets or false errors.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
