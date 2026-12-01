const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8').replace(/\r\n/g, '\n');
const extract = (start, end) => html.slice(html.indexOf(start), html.indexOf(end, html.indexOf(start)));
const storage = new Map();
const user = { id: 'collector' };
const classes = () => {
  const values = new Set(['hidden']);
  return { add: name => values.add(name), remove: name => values.delete(name), contains: name => values.has(name),
    toggle: (name, force) => force ? values.add(name) : values.delete(name) };
};
function makeContext() {
  const nodes = new Map(['lootDropModal', 'lootDropIcon', 'pendingLootNotice', 'lootDropName',
    'lootDropCategory', 'lootDropDesc', 'lootDropRarityBadge'].map(id => [id, { classList: classes(), textContent: '' }]));
  const context = vm.createContext({ currentUser: user, token: 'token', console,
    _startupPromptsPaused: false, _onboardingActive: false, _onboardingQuietSession: false,
    localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
    document: { getElementById: id => nodes.get(id) }, RARITY_ICONS: { common: 'C' },
    showGamificationRewardNote() {}, api: async () => ({ drop: context.drop }),
    setTimeout() {}, clearTimeout() {}, toast() {},
  });
  vm.runInContext(extract('let _pendingDrop = null;', '/**\n * "Keep" button handler'), context);
  return { context, nodes };
}
async function main() {
  let { context, nodes } = makeContext();
  context.drop = { dropId: 'reward-one', collectibleId: 'item', collectibleName: 'Item', rarity: 'common' };
  // The profile read must have enabled=true so pending reward recovery is allowed.
  context.api = async (_method, url) => url.endsWith('/profile') ? { enabled: true } : { drop: context.drop };
  await context.refreshPendingDrop();
  assert.equal(nodes.get('lootDropModal').classList.contains('hidden'), false);
  context.closeLootDropModal({ dismiss: true });
  await context.refreshPendingDrop();
  assert.equal(nodes.get('lootDropModal').classList.contains('hidden'), true);
  assert.equal(nodes.get('pendingLootNotice').classList.contains('hidden'), false);
  await context.reviewPendingLootDrop();
  assert.equal(nodes.get('lootDropModal').classList.contains('hidden'), false, 'Dismissed rewards can still be reviewed manually');
  await context.refreshPendingDrop();
  assert.equal(nodes.get('lootDropModal').classList.contains('hidden'), false, 'Background recovery must not close a manually reviewed reward');
  context.closeLootDropModal({ dismiss: true });

  ({ context, nodes } = makeContext());
  context.drop = { dropId: 'reward-one', collectibleId: 'item', rarity: 'common' };
  context.api = async (_method, url) => url.endsWith('/profile') ? { enabled: true } : { drop: context.drop };
  await context.refreshPendingDrop();
  assert.equal(nodes.get('lootDropModal').classList.contains('hidden'), true, 'Dismissal survives reload');
  context.drop = { ...context.drop, dropId: 'reward-two' };
  await context.refreshPendingDrop();
  assert.equal(nodes.get('lootDropModal').classList.contains('hidden'), false, 'A new reward can appear even for the same item');
  context.closeLootDropModal();
  await context.refreshPendingDrop();
  assert.equal(nodes.get('lootDropModal').classList.contains('hidden'), false, 'Programmatic close does not suppress retryable rewards');

  const promptStorage = context.localStorage;
  for (const id of ['collector', 'collector', 'other']) {
    let shown = 0;
    const prompt = vm.createContext({ currentUser: { id }, gamificationEnabled: true, arcadePseudonym: '',
      _startupPromptsPaused: false, _onboardingQuietSession: false,
      localStorage: promptStorage, _arcadePseudonymPromptsShown: new Set(), openArcadePseudonymModal() { shown++; } });
    vm.runInContext(extract('function maybeShowArcadePseudonymPrompt()', 'function openArcadePseudonymModal()'), prompt);
    prompt.maybeShowArcadePseudonymPrompt(); prompt.maybeShowArcadePseudonymPrompt();
    assert.equal(shown, storage.has('checked:' + id) ? 0 : 1, 'Arcade onboarding is remembered independently per account');
    storage.set('checked:' + id, '1');
  }

  const ids = [...html.matchAll(/<div id="([^"]+)" class="modal-overlay hidden"/g)].map(match => match[1]);
  const closed = [];
  const sheets = ids.map(id => ({ parentElement: { id }, button: null,
    querySelector() { return this.button; }, prepend(button) { this.button = button; } }));
  const document = { querySelectorAll: () => sheets,
    createElement: () => ({ setAttribute(name, value) { this[name] = value; }, addEventListener(_event, callback) { this.click = callback; } }) };
  const buttons = vm.createContext({ document, closeOverlayById: id => closed.push(id) });
  vm.runInContext(extract('function initDialogCloseButtons()', 'function closeOpenAppOverlays()'), buttons);
  buttons.initDialogCloseButtons(); buttons.initDialogCloseButtons();
  for (const sheet of sheets) {
    assert.equal(sheet.button['aria-label'], 'Close dialog');
    assert.equal(sheet.button.textContent, '×');
    sheet.button.click({ stopPropagation() {} });
  }
  assert.deepEqual(closed, ids);
  console.log('Dialog X buttons, one-time onboarding, reward dismissal/reload/review, and new-reward checks passed.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
