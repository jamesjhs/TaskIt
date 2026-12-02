const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../server/games/public/js/game-whac-a-bug.js'), 'utf8');
const arcadeWrapper = fs.readFileSync(path.join(__dirname, '../server/games/public/js/arcade-wrapper.js'), 'utf8');
const tableSource = arcadeWrapper.slice(arcadeWrapper.indexOf('function renderArcadeHighScores('), arcadeWrapper.indexOf('/** Default opening/results flow.'));

function game(autoStart = true, overrides = {}) {
  const elements = new Map();
  const timers = new Map();
  let nextId = 0;
  let now = 0;
  let roll = 0;
  let module;
  const posted = [];
  const context = {
    submitScore: async score => { posted.push(score); return { score }; },
    getHighScores: async () => [{ pseudonym: '<b>Player</b>', score: 42, isMine: 1 }],
    ...overrides,
  };
  function element() {
    return {
      textContent: '', className: '', style: {}, listeners: {}, children: [],
      classList: { add() {}, remove() {} },
      appendChild(child) { this.children.push(child); if (child.id) elements.set(child.id, child); },
      addEventListener(event, callback) { this.listeners[event] = callback; },
      setAttribute() {}, focus() {},
      replaceChildren(...children) { this.children = children; },
    };
  }
  elements.set('arcadeGameFrame', element());
  function schedule(callback, delay, repeat) {
    const id = ++nextId;
    timers.set(id, { callback, delay, repeat, at: now + delay });
    return id;
  }
  vm.runInNewContext(tableSource + '\nwindow.TaskItArcade.renderHighScores = renderArcadeHighScores;\n' + source, {
    window: { TaskItArcade: { register(value) { module = value; } } },
    document: { createElement: element, getElementById: id => elements.get(id) },
    Math: Object.assign(Object.create(Math), { random: () => roll }),
    Date: { now: () => now },
    setInterval: (callback, delay) => schedule(callback, delay, true),
    setTimeout: (callback, delay) => schedule(callback, delay, false),
    clearInterval: id => timers.delete(id), clearTimeout: id => timers.delete(id),
  });
  function advance(ms) {
    const target = now + ms;
    while (true) {
      const next = [...timers.entries()].filter(([, timer]) => timer.at <= target)
        .sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break;
      const [id, timer] = next;
      now = timer.at;
      if (timer.repeat) timer.at += timer.delay;
      else timers.delete(id);
      timer.callback();
    }
    now = target;
  }
  module.mount(null, context);
  if (autoStart) elements.get('wab-play').listeners.click();
  return {
    module, elements, timers, advance, posted,
    mount() { module.mount(null, context); },
    play() { elements.get('wab-play').listeners.click(); },
    setRoll(value) { roll = value; },
    text(id) { return elements.get(id).textContent; },
    spawnInterval() { return [...timers.values()].find(timer => timer.repeat && timer.delay !== 1000); },
    spawn() { this.spawnInterval().callback(); },
    cell(type) { return [...elements.values()].find(el => el.className === 'wab-cell wab-cell--' + type); },
    lifetime() { return [...timers.values()].filter(timer => !timer.repeat).at(-1).delay; },
  };
}

const round = game();
round.spawn();
assert.equal(round.lifetime(), 1800);
const bug = round.cell('bug');
bug.listeners.click();
bug.listeners.click();
assert.equal(round.text('wab-score'), 'Score: 19', 'A whacked bug cannot be farmed during its animation');
round.advance(15000);
assert(round.spawnInterval().delay < 700, 'Pace increases after 15 seconds');
round.spawn();
assert(round.lifetime() < 1800, 'Bugs disappear sooner as difficulty increases');
const fasterInterval = round.spawnInterval().delay;
round.module.addTime(900);
assert.equal(round.spawnInterval().delay, fasterInterval, 'Buying time does not reset difficulty');
round.advance(135000);
assert.equal(round.spawnInterval().delay, 280, 'Long rounds have a bounded but challenging spawn pace');
round.spawn();
assert.equal(round.lifetime(), 720);
round.setRoll(0.8);
round.spawn();
assert(round.cell('error'), 'Rolls that produced early golden bugs produce late-game hazards');
round.setRoll(0.66);
round.spawn();
const beforeBonus = Number(round.text('wab-timer').match(/(\d+)s/)[1]);
round.cell('golden').listeners.click();
assert.equal(Number(round.text('wab-timer').match(/(\d+)s/)[1]), beforeBonus + 1, 'Late golden bugs add only one second');
round.module.unmount();
assert.equal(round.timers.size, 0, 'Unmount clears spawn, countdown, and hit-animation timers');
round.mount();
round.play();
assert.equal(round.spawnInterval().delay, 700, 'A fresh game resets difficulty');
assert.equal(round.text('wab-score'), 'Score: 0');
round.setRoll(0.8);
round.spawn();
const golden = round.cell('golden');
golden.listeners.click();
golden.listeners.click();
assert.match(round.text('wab-timer'), /60s$/, 'Early golden bugs add five seconds only once');
assert.equal(round.text('wab-score'), 'Score: 39');
round.module.unmount();

const idle = game();
idle.advance(55000);
assert.match(idle.text('wab-msg'), /Time/);
assert.equal(idle.timers.size, 0, 'The base countdown still ends the game');
assert.equal(idle.module.getHighScore(), null);
assert.deepEqual(idle.posted, [0]);
console.log('Whac-A-Bug: difficulty progression, time bonuses, single-hit scoring, replay, and cleanup passed.');

(async () => {
  const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
  const board = game(false);
  assert.equal(board.timers.size, 0, 'The opening board waits for Start Game');
  await flush();
  const scoreRow = board.elements.get('wab-high-scores').children[0].children[2].children[0];
  assert.equal(scoreRow.children[1].textContent, '<b>Player</b> (you)');
  assert.equal(scoreRow.children[2].textContent, '42');
  assert.deepEqual(board.posted, [], 'Opening the board never submits a score');
  assert.equal(board.module.handleBack(), false, 'Back from the opening board leaves the arcade');
  board.play();
  board.spawn();
  board.cell('bug').listeners.click();
  assert.equal(board.module.handleBack(), true, 'Back during play ends the round and shows scores');
  assert.equal(board.timers.size, 0);
  assert.match(board.text('wab-msg'), /Round ended.*1/);
  assert.deepEqual(board.posted, [19]);
  assert.equal(board.module.handleBack(), false, 'A second Back exits without posting again');
  await flush();
  board.play();
  board.advance(55000);
  await flush();
  assert.deepEqual(board.posted, [19, 0], 'Replay submits its own result once');
  const unavailable = game(false, { getHighScores: async () => { throw Error('offline'); } });
  await flush();
  assert.match(unavailable.text('wab-board-status'), /Could not load/);
  unavailable.play();
  assert(unavailable.spawnInterval(), 'Leaderboard failures do not prevent play');
  let resolveRows;
  const delayed = game(false, { getHighScores: () => new Promise(resolve => { resolveRows = resolve; }) });
  const oldList = delayed.elements.get('wab-high-scores');
  delayed.module.unmount();
  resolveRows([{ pseudonym: 'Late', score: 10 }]);
  await flush();
  assert.equal(oldList.children.length, 0, 'Unmount invalidates pending leaderboard requests');
  const wrapper = fs.readFileSync(path.join(__dirname, '../server/games/public/js/arcade-wrapper.js'), 'utf8');
  const closeSource = wrapper.slice(wrapper.indexOf('function closeArcade(options = {})'), wrapper.indexOf('\n}', wrapper.indexOf('function closeArcade(options = {})')) + 2);
  const exiting = game();
  let backs = 0;
  const wrapperContext = vm.createContext({
    document: { getElementById: () => ({ classList: { contains: () => false } }) },
    activeArcadeGameInstance: exiting.module,
    history: { state: { arcadeBadgeKey: 'test' }, back() { backs++; } },
  });
  vm.runInContext(closeSource, wrapperContext);
  vm.runInContext('closeArcade()', wrapperContext);
  assert.equal(backs, 0, 'The wrapper preserves the overlay to display results on the first exit');
  assert.equal(exiting.timers.size, 0);
  vm.runInContext('closeArcade()', wrapperContext);
  assert.equal(backs, 1, 'The wrapper navigates back on the second exit');
  console.log('Whac-A-Bug: opening/results boards, safe names, score submission, Back, replay, and loading failures passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
