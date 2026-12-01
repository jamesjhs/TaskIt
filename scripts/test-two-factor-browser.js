const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const extract = (start, end) => html.slice(html.indexOf(start), html.indexOf(end, html.indexOf(start)));
const auth = { token: 'verified-token', user: { id: 'owner', username: 'Owner' }, expiresAt: Date.now() + 60000 };
const response = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });

function browser(fetch) {
  const nodes = new Map(), storage = new Map(), messages = [], logs = [], requests = [];
  let starts = 0, logouts = 0;
  const get = id => {
    if (!nodes.has(id)) {
      const hidden = new Set();
      nodes.set(id, { value: '', disabled: false,
        classList: { add: name => hidden.add(name), remove: name => hidden.delete(name), contains: name => hidden.has(name) },
        addEventListener(name, handler) { this[name] = handler; },
      });
    }
    return nodes.get(id);
  };
  const context = vm.createContext({ token: '', currentUser: null,
    console: { debug: (...args) => logs.push(args.join(' ')), error() {} },
    document: { getElementById: get },
    fetch: async (url, opts) => { requests.push({ url, body: JSON.parse(opts.body || '{}') }); return fetch(url, opts); },
    toast: message => messages.push(message),
    localStorage: { setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
    sessionStorage: {}, clearStoredAuth() {}, schedulePendingDropRefresh() {},
    initApp: () => { starts++; }, logout: () => { logouts++; },
  });
  vm.runInContext(extract('async function api(method, path, body)', '// ========== Toast'), context);
  vm.runInContext(extract('let _otpSessionId = null;', 'async function handleLogin('), context);
  vm.runInContext(extract('function storeAuth(data)', 'function logout()'), context);
  const run = code => vm.runInContext(code, context);
  run('_otpSessionId = "challenge"');
  get('otpCode').value = '123456';
  return { context, run, get, messages, logs, requests, storage, starts: () => starts, logouts: () => logouts };
}

async function main() {
  for (const [status, message] of [[401, 'Incorrect verification code'], [400, 'Invalid or expired verification code'], [429, 'Too many incorrect verification attempts']]) {
    const test = browser(async () => response(status, { error: message }));
    await test.context.handleOTPVerify();
    assert.deepEqual(test.messages, [message]);
    assert.equal(test.logouts(), 0, 'OTP rejection is not an expired authenticated session');
    assert.equal(test.starts(), 0);
    assert.equal(test.storage.size, 0);
    assert.equal(test.run('_otpSessionId'), 'challenge');
    assert.equal(test.get('otpModal').classList.contains('hidden'), false);
    assert.equal(test.get('otpVerifyBtn').disabled, false);
    assert.ok(!test.logs.some(line => line.includes('verified successfully')));
  }
  for (const body of [null, {}, { token: 'token' }, { token: '', user: { id: 'owner' } }]) {
    const test = browser(async () => response(200, body));
    await test.context.handleOTPVerify();
    assert.match(test.messages[0], /did not return a valid session/);
    assert.equal(test.starts(), 0);
    assert.equal(test.get('otpModal').classList.contains('hidden'), false);
  }
  let release;
  const success = browser(async url => {
    if (url.endsWith('/auth/login')) return response(200, { status: 'otp_required', sessionId: 'new-challenge' });
    await new Promise(resolve => { release = resolve; });
    return response(200, auth);
  });
  success.get('loginEmail').value = 'owner@example.test';
  success.get('loginPassword').value = 'password';
  await success.context.handlePasswordLogin();
  success.get('otpCode').value = '123456';
  const pending = success.context.handleOTPVerify();
  assert.equal(success.get('otpVerifyBtn').disabled, true);
  await success.context.handleOTPVerify();
  let prevented = false;
  success.get('otpCode').keydown({ key: 'Enter', preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(success.requests.filter(request => request.url.endsWith('/verify-otp')).length, 1);
  assert.equal(success.requests.at(-1).body.sessionId, 'new-challenge');
  release();
  await pending;
  assert.equal(success.starts(), 1);
  assert.equal(success.storage.get('taskitToken'), auth.token);
  assert.equal(success.get('otpModal').classList.contains('hidden'), true);
  assert.equal(success.run('_otpSessionId'), null);
  assert.deepEqual(success.messages, []);

  const cancelled = browser(async () => { await new Promise(resolve => { release = resolve; }); return response(200, auth); });
  const late = cancelled.context.handleOTPVerify();
  cancelled.context.cancelOTP();
  release();
  await late;
  assert.equal(cancelled.starts(), 0, 'A cancelled request must not sign the user in later');
  assert.equal(cancelled.get('otpVerifyBtn').disabled, false);

  let attempt = 0;
  const retry = browser(async () => { if (++attempt === 1) throw new Error('Network unavailable'); return response(200, auth); });
  await retry.context.handleOTPVerify();
  assert.equal(retry.get('otpVerifyBtn').disabled, false);
  await retry.context.handleOTPVerify();
  assert.equal(retry.starts(), 1);

  const expired = browser(async () => response(401, { error: 'Expired session' }));
  await expired.context.api('GET', '/users/me');
  assert.equal(expired.logouts(), 1, 'Authenticated API expiry must retain the logout behavior');
  console.log('Browser 2FA: rejected/null responses, password-to-OTP success, duplicate submissions, cancellation, retries and session expiry passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
