const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '../server/games/public');
const wrapper = fs.readFileSync(path.join(root, 'js/arcade-wrapper.js'), 'utf8');
const shared = wrapper.slice(wrapper.indexOf('function renderArcadeHighScores('), wrapper.indexOf('async function submitArcadeHighScore('));
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

function harness() {
  let document;
  class Element {
    constructor(tag) { this.tagName = tag; this.children = []; this.listeners = {}; this.style = {}; this.dataset = {}; this.className = ''; this.disabled = false; }
    get ownerDocument() { return document; }
    get classList() { return { add: value => { this.className += ' ' + value; }, remove() {} }; }
    set innerHTML(value) { assert.equal(typeof value, 'string'); this.replaceChildren(); }
    appendChild(child) { child.parentNode = this; this.children.push(child); return child; }
    replaceChildren(...children) { this.children = []; children.forEach(child => this.appendChild(child)); }
    insertBefore(child, before) { child.parentNode = this; this.children.splice(this.children.indexOf(before), 0, child); }
    after(child) { child.parentNode = this.parentNode; this.parentNode.children.splice(this.parentNode.children.indexOf(this) + 1, 0, child); }
    remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(child => child !== this); }
    addEventListener(type, listener) { this.listeners[type] = listener; }
    setAttribute(name, value) { this[name] = value; }
    focus() {}
    click() { if (!this.disabled) this.listeners.click?.(); }
  }
  const frame = new Element('main'); frame.id = 'arcadeGameFrame';
  const all = (element = frame) => [element, ...element.children.flatMap(child => all(child))];
  const match = (el, selector) => selector.startsWith('#') ? el.id === selector.slice(1) : selector.startsWith('.') ? el.className.split(' ').includes(selector.slice(1)) : el.tagName === selector;
  document = {
    createElement: tag => new Element(tag),
    getElementById: id => all().find(el => el.id === id),
    querySelector: selector => all().find(el => match(el, selector.split(' ').at(-1))),
    querySelectorAll: selector => all().filter(el => match(el, selector.split(' ').at(-1))),
    addEventListener() {}, removeEventListener() {},
  };
  const sandbox = vm.createContext({ document, window: { TaskItArcade: { scoreAliases: new Map() } }, Math: Object.create(Math), Date: class extends Date { static now() { return 1000000; } }, Promise });
  vm.runInContext(shared, sandbox);
  sandbox.window.TaskItArcade.renderHighScores = sandbox.renderArcadeHighScores;
  let definition;
  sandbox.window.TaskItArcade.register = value => { definition = value; };
  return { frame, document, all, sandbox, load(file) { vm.runInContext(fs.readFileSync(path.join(root, 'js', file), 'utf8'), sandbox); return definition; } };
}

(async () => {
  const h = harness();
  const posted = [];
  let gameContext;
  let mounts = 0;
  let unmounts = 0;
  let resolveSave;
  const rows = Array.from({ length: 25 }, (_, i) => ({ rank: i + 1, pseudonym: i ? 'Player' : '<img src=x onerror=alert(1)>', score: 100 - i, isMine: i === 0 }));
  const context = {
    gameId: 'future_game', title: 'Future Game', getHighScores: async () => rows,
    submitScore: score => { posted.push(score); return new Promise(resolve => { resolveSave = resolve; }); },
  };
  const definition = {
    mount(frame, ctx) { mounts++; gameContext = ctx; frame.replaceChildren(); return { unmount() { unmounts++; }, getScore() { return 17; } }; },
  };
  const instance = h.sandbox.mountArcadeWithHighScores(h.frame, context, definition);
  assert.equal(mounts, 0, 'New games receive the opening board before mount');
  await flush();
  const table = h.all().find(el => el.tagName === 'table');
  assert.deepEqual(table.children[1].children[0].children.map(el => el.textContent), ['Rank', 'Player', 'Score']);
  assert.equal(table.children[2].children.length, 20);
  assert.equal(table.children[2].children[0].children[1].textContent, '<img src=x onerror=alert(1)> (you)');
  h.all().find(el => el.tagName === 'button').click();
  assert.equal(mounts, 1);
  assert.equal(instance.handleBack(), true);
  assert.equal(unmounts, 1, 'Gameplay is stopped before showing results');
  gameContext.finishRound(999);
  await flush();
  assert.deepEqual(posted, [17], 'Back and repeated finish calls submit once');
  assert.equal(h.all().find(el => el.tagName === 'button').disabled, true, 'Replay waits for the score save');
  resolveSave({ score: 17 });
  await flush();
  assert.equal(instance.getHighScore(), null, 'Closing results cannot submit a duplicate');
  assert.equal(instance.handleBack(), false);
  const oldContext = gameContext;
  h.all().find(el => el.tagName === 'button').click();
  oldContext.finishRound(999);
  gameContext.submitScore(25);
  await flush();
  assert.deepEqual(posted, [17, 25]);
  resolveSave({ score: 25 });
  await flush();
  instance.unmount();

  const offline = harness();
  offline.sandbox.mountArcadeWithHighScores(offline.frame, { ...context, getHighScores: async () => { throw Error('offline'); } }, definition);
  await flush();
  assert.match(offline.all().find(el => el.tagName === 'caption').textContent, /Could not load/);
  assert.equal(offline.all().find(el => el.tagName === 'button').disabled, false);

  // Real puzzle completion must transition to the shared results flow.
  for (const [file, play, expected] of [
    ['game-hangman.js', game => { for (const letter of new Set('DEADLINE')) game.all().find(el => el.tagName === 'button' && el.textContent === letter).click(); }, 2479],
    ['game-code-breaker.js', game => { for (let i = 0; i < 4; i++) game.all().filter(el => el.className.includes('cb-peg--active'))[i].click(); game.document.getElementById('cb-submit').click(); }, 10999],
  ]) {
    const game = harness();
    let randomCalls = 0;
    game.sandbox.Math.random = file === 'game-hangman.js' ? () => randomCalls++ === 0 ? 0.7 : 0 : () => 0;
    const module = game.load(file);
    const scores = [];
    const flow = game.sandbox.mountArcadeWithHighScores(game.frame, { ...context, submitScore: async score => { scores.push(score); return { score }; } }, module);
    await flush(); game.all().find(el => el.tagName === 'button').click();
    play(game); await flush();
    assert.deepEqual(scores, [expected], file + ' posts its completion score');
    assert(game.all().some(el => el.tagName === 'table'), file + ' shows the shared results table');
    flow.unmount();
  }

  // Existing menus opt into their own screens, and all reuse the shared renderer.
  for (const filename of ['game-secondlook.js', 'game-labyrinth.js', 'game-whac-a-bug.js']) {
    const game = harness();
    assert.equal(game.load(filename).highScoreScreens, 'game', filename);
  }
  const labyrinth = fs.readFileSync(path.join(root, 'labyrinth/labyrinth.html'), 'utf8');
  assert(labyrinth.includes('window.parent.TaskItArcade.renderHighScores(shared,'));
  assert(labyrinth.includes('href="/games/css/arcade.css"'));
  for (const script of labyrinth.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) new vm.Script(script[1]);
  const child = harness();
  const oldTable = child.document.createElement('table'); oldTable.id = 'scores'; child.frame.appendChild(oldTable);
  child.sandbox.window.parent = { TaskItArcade: { renderHighScores: child.sandbox.renderArcadeHighScores } };
  child.sandbox.globalScoresLoaded = true;
  child.sandbox.loadScores = () => rows.slice(0, 20).map(row => ({ name: row.pseudonym, score: row.score, level: row.isMine ? 'You' : '-' }));
  const renderStart = labyrinth.indexOf('      function renderScoresInto(tableId, skipApiRefresh)');
  const renderEnd = labyrinth.indexOf('      /*', renderStart);
  vm.runInContext(labyrinth.slice(renderStart, renderEnd), child.sandbox);
  vm.runInContext('renderScoresInto("scores", true)', child.sandbox);
  assert.equal(oldTable.hidden, true);
  const childTable = child.document.getElementById('scoresShared').children[0];
  assert.equal(childTable.children[2].children.length, 20, 'Labyrinth uses the same 20-row table');
  assert.equal(childTable.children[2].children[0].children[1].textContent, '<img src=x onerror=alert(1)> (you)');
  console.log('Arcade high scores: shared table, future-game defaults, scoring, Back, replay, safe names, failures, and native menu reuse passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
