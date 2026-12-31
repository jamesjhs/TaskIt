const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const html = fs.readFileSync(require('node:path').join(__dirname, '../public/index.html'), 'utf8');
const source = html.slice(html.indexOf('// ========== Alexa Admin Settings =========='), html.indexOf('// ========== End Alexa Admin Settings =========='));

async function main() {
  const nodes = Object.fromEntries(['AmazonClientId', 'AmazonClientSecret', 'Controls', 'Reload', 'SkillId', 'ClientId', 'ClientSecret', 'RedirectUris', 'Enabled', 'SecretStatus', 'Status', 'Diagnostics', 'SecretToggle', 'SecretShowIcon', 'SecretHideIcon']
    .map(name => ['adminAlexa' + name, { value: '', checked: false, disabled: false, type: 'password', textContent: '', setAttribute(name, value) { this[name] = value; } }]));
  let saved = { enabled: true, skillId: 'amzn1.ask.skill.ui-test', clientId: 'taskwhack-alexa',
    redirectUris: ['https://layla.amazon.com/api/skill/link/ui-test'], clientSecretConfigured: true, configured: true };
  let failRead = false, failWrite = false, finishWrite, finishReveal, failReveal = false;
  const requests = [], notices = [];
  const context = vm.createContext({ document: { getElementById: id => nodes[id] },
    window: { crypto: webcrypto }, Uint8Array,
    toast: (...args) => notices.push(args),
    api: async (method, path, body) => {
      requests.push({ method, path, body });
      if (path === '/admin/alexa/client-secret') {
        if (failReveal) throw Error('Service unavailable');
        if (finishReveal === 'hold') await new Promise(resolve => { finishReveal = resolve; });
        return { clientSecret: 'saved-test-secret-at-least-32-characters' };
      }
      assert.equal(path, '/admin/alexa');
      if (method === 'GET') {
        if (failRead) throw Error('Service unavailable');
        return saved;
      }
      if (failWrite) throw Error('Could not save');
      if (finishWrite === 'hold') await new Promise(resolve => { finishWrite = resolve; });
      saved = { ...body, clientSecretConfigured: true, configured: body.enabled };
      delete saved.clientSecret;
      return saved;
    },
  });
  vm.runInContext(source, context);
  await context.loadAlexaSettings();
  assert.equal(nodes.adminAlexaControls.disabled, false);
  assert.equal(nodes.adminAlexaSkillId.value, saved.skillId);
  assert.equal(nodes.adminAlexaClientSecret.value, '', 'Saved secret is not fetched on settings load');
  assert.match(nodes.adminAlexaSecretStatus.textContent, /hidden/);
  assert.match(nodes.adminAlexaStatus.textContent, /enabled and configured/);
  assert.match(nodes.adminAlexaDiagnostics.textContent, /No recent/);
  saved.diagnostics = [{ at: Date.now(), stage: 'Token exchange', outcome: 'failed', message: 'The client secret did not match.' }];
  await context.loadAlexaSettings();
  assert.match(nodes.adminAlexaDiagnostics.textContent, /Token exchange \(failed\): The client secret did not match/);
  assert.equal(requests.some(r => r.path.endsWith('/client-secret')), false);
  await context.toggleAlexaClientSecret();
  assert.equal(nodes.adminAlexaClientSecret.value, 'saved-test-secret-at-least-32-characters');
  assert.equal(nodes.adminAlexaClientSecret.type, 'text');
  assert.equal(nodes.adminAlexaSecretToggle['aria-pressed'], 'true');
  assert.equal(nodes.adminAlexaSecretShowIcon.hidden, true);
  assert.equal(nodes.adminAlexaSecretHideIcon.hidden, false);
  await context.toggleAlexaClientSecret();
  assert.equal(nodes.adminAlexaClientSecret.value, '', 'Hiding a fetched secret clears it');
  assert.equal(nodes.adminAlexaClientSecret.type, 'password');
  assert.equal(nodes.adminAlexaSecretToggle['aria-label'], 'Show client secret');
  failReveal = true;
  await context.toggleAlexaClientSecret();
  assert.equal(nodes.adminAlexaClientSecret.type, 'password');
  assert.match(nodes.adminAlexaSecretStatus.textContent, /Could not show/);
  failReveal = false;
  await context.toggleAlexaClientSecret();
  await context.handleAlexaSave({ preventDefault() {} });
  assert.equal(requests.at(-1).body.clientSecret, '', 'Viewing the saved secret must not resubmit it');
  notices.length = 0;
  requests.length = 0;
  finishReveal = 'hold';
  const pending = context.toggleAlexaClientSecret();
  await context.toggleAlexaClientSecret();
  assert.equal(requests.length, 1, 'Duplicate reveals are blocked');
  context.hideAlexaClientSecret();
  finishReveal(); await pending;
  assert.equal(nodes.adminAlexaClientSecret.value, '', 'Late response cannot restore a hidden secret');
  finishReveal = undefined;
  finishReveal = 'hold';
  const edited = context.toggleAlexaClientSecret();
  nodes.adminAlexaClientSecret.value = 'typed-secret-at-least-32-characters';
  context.markAlexaSecretEdited();
  finishReveal(); await edited;
  assert.equal(nodes.adminAlexaClientSecret.value, 'typed-secret-at-least-32-characters');
  await context.toggleAlexaClientSecret();
  await context.toggleAlexaClientSecret();
  assert.equal(nodes.adminAlexaClientSecret.value, 'typed-secret-at-least-32-characters', 'Hiding an edited secret preserves it');
  context.hideAlexaClientSecret(true);
  assert.equal(nodes.adminAlexaClientSecret.value, '', 'Logout cleanup clears unsaved values too');
  context.generateAlexaSecret();
  const generated = nodes.adminAlexaClientSecret.value;
  assert.match(generated, /^[0-9a-f]{64}$/);
  assert.equal(nodes.adminAlexaClientSecret.type, 'password', 'Generated secrets start masked');
  const beforeToggle = requests.length;
  await context.toggleAlexaClientSecret();
  assert.equal(nodes.adminAlexaClientSecret.type, 'text');
  assert.equal(requests.length, beforeToggle, 'Generated secrets reveal locally');
  assert.match(nodes.adminAlexaSecretStatus.textContent, /not yet saved/);
  nodes.adminAlexaRedirectUris.value = ' https://layla.amazon.com/api/skill/link/ui-test ,\nhttps://pitangui.amazon.com/api/skill/link/ui-test\n';
  finishWrite = 'hold';
  const save = context.handleAlexaSave({ preventDefault() {} });
  assert.equal(nodes.adminAlexaControls.disabled, true);
  assert.equal(nodes.adminAlexaReload.disabled, true);
  await context.handleAlexaSave({ preventDefault() {} });
  await context.loadAlexaSettings();
  assert.equal(requests.filter(r => r.method === 'PUT').length, 1, 'Duplicate save/reload cannot overwrite an in-flight save');
  finishWrite(); await save;
  assert.equal(requests.at(-1).body.clientSecret, generated);
  assert.equal(requests.at(-1).body.redirectUris.length, 2);
  assert.equal(nodes.adminAlexaClientSecret.value, '', 'Secret is cleared only after confirmed save');
  assert.equal(nodes.adminAlexaClientSecret.type, 'password');
  assert.equal(nodes.adminAlexaControls.disabled, false);
  assert.equal(nodes.adminAlexaReload.disabled, false);
  assert(notices.some(args => args[0] === 'Alexa settings saved.'));
  failWrite = true;
  context.generateAlexaSecret(); const unsaved = nodes.adminAlexaClientSecret.value;
  await context.handleAlexaSave({ preventDefault() {} });
  assert.equal(nodes.adminAlexaClientSecret.value, unsaved, 'Failed saves preserve the new secret for retry');
  assert.match(nodes.adminAlexaStatus.textContent, /not confirmed saved/);
  assert.equal(nodes.adminAlexaControls.disabled, false);
  failRead = true;
  await context.loadAlexaSettings();
  assert.equal(nodes.adminAlexaControls.disabled, true, 'A failed read must not allow saving unknown/stale settings');
  context.generateAlexaSecret(); assert.equal(nodes.adminAlexaClientSecret.value, unsaved);
  assert.equal(nodes.adminAlexaReload.disabled, false, 'Reload remains available after failure');
  failRead = false;
  await context.loadAlexaSettings();
  assert.equal(nodes.adminAlexaControls.disabled, false);
  assert.equal(nodes.adminAlexaClientSecret.value, '');
  console.log('Alexa admin UI: loading, secret generation/clearing, save/reload guards, failure recovery and retry passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
