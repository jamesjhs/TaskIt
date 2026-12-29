const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(require('node:path').join(__dirname, '../public/index.html'), 'utf8');
const source = html.slice(html.indexOf('const _adminTurnstileTests ='), html.indexOf('async function loadVapidSettings()'));

async function main() {
  for (const site of ['taskit', 'taskwhack']) {
    const nodes = Object.fromEntries(['TestButton', 'TestStatus', 'TestWidget', 'SiteKey', 'SecretKey', 'Enabled']
      .map(name => [name, { value: '', textContent: '', disabled: false }]));
    nodes.SiteKey.value = 'saved-key'; nodes.Enabled.checked = true;
    let options, removed = 0, posted = 0, fail = false;
    const timers = new Map();
    const context = vm.createContext({
      turnstileAdminNode: name => nodes[name],
      setTimeout: callback => { const id = timers.size + 1; timers.set(id, callback); return id; },
      clearTimeout: id => timers.delete(id),
      window: { turnstile: {
        render(container, config) { assert.equal(container, nodes.TestWidget); options = config; return 'test-widget'; },
        remove(id) { assert.equal(id, 'test-widget'); removed++; },
      } },
      api: async (method, path, body) => {
        assert.equal(path, '/admin/turnstile/' + site + '/test');
        if (method === 'GET') return { site_key: 'saved-key', hostname: 'www.taskwhack.com', enabled: true };
        posted++; assert.equal(body.turnstileToken, 'fresh-token'); assert.equal(body.site_key, 'saved-key');
        if (fail) throw Error('Cloudflare rejected the saved secret.');
        return { success: true, message: 'Passed: verified hostname and action.' };
      },
    });
    vm.runInContext(source, context);
    await context.testAdminTurnstile(site);
    assert.equal(nodes.TestButton.disabled, true);
    assert.equal(options.action, 'auth');
    await options.callback('fresh-token');
    assert.match(nodes.TestStatus.textContent, /Passed/);
    assert.equal(nodes.TestButton.disabled, false);
    assert.equal(removed, 1); assert.equal(timers.size, 0);
    await options.callback('fresh-token');
    assert.equal(posted, 1, 'Ignore callbacks from a finished test');
    fail = true;
    await context.testAdminTurnstile(site);
    await options.callback('fresh-token');
    assert.match(nodes.TestStatus.textContent, /Failed:.*saved secret/);
    assert.equal(nodes.TestButton.disabled, false);
    await context.testAdminTurnstile(site);
    options['error-callback']('110200');
    assert.match(nodes.TestStatus.textContent, /110200/);
    assert.equal(nodes.TestButton.disabled, false);
    await context.testAdminTurnstile(site);
    options['expired-callback']();
    assert.match(nodes.TestStatus.textContent, /expired/);
    await context.testAdminTurnstile(site);
    [...timers.values()][0]();
    assert.match(nodes.TestStatus.textContent, /timed out/);
    nodes.SecretKey.value = 'unsaved-secret';
    await context.testAdminTurnstile(site);
    assert.match(nodes.TestStatus.textContent, /Save your changes/);
    assert.equal(nodes.TestButton.disabled, false);
    assert.equal(timers.size, 0);
  }
  console.log('Admin Turnstile UI: saved settings, verification, errors, retries and cleanup passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
