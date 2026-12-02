const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../server/games/public/js/game-whac-a-bug.js'), 'utf8');

function game() {
  const elements = new Map();
  const timers = new Map();
  let nextId = 0;
  let now = 0;
  let roll = 0;
  let module;
  function element() {
    return {
      textContent: '', className: '', style: {}, listeners: {},
      classList: { add() {}, remove() {} },
      appendChild(child) { if (child.id) elements.set(child.id, child); },
      addEventListener(event, callback) { this.listeners[event] = callback; },
    };
  }
  elements.set('arcadeGameFrame', element());
  function schedule(callback, delay, repeat) {
    const id = ++nextId;
    timers.set(id, { callback, delay, repeat, at: now + delay });
    return id;
  }
  vm.runInNewContext(source, {
    window: { TaskItArcade: { register(value) { module = value; } } },
    document: { createElement: element, getElementById: id => elements.get(id) },
    Math: Object.assign(Object.create(Math), { random: () => roll }),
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
  module.mount();
  return {
    module, elements, timers, advance,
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
assert.equal(round.text('wab-score'), 'Score: 1', 'A whacked bug cannot be farmed during its animation');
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
round.module.mount();
assert.equal(round.spawnInterval().delay, 700, 'A fresh game resets difficulty');
assert.equal(round.text('wab-score'), 'Score: 0');
round.setRoll(0.8);
round.spawn();
const golden = round.cell('golden');
golden.listeners.click();
golden.listeners.click();
assert.match(round.text('wab-timer'), /60s$/, 'Early golden bugs add five seconds only once');
assert.equal(round.text('wab-score'), 'Score: 3');
round.module.unmount();

const idle = game();
idle.advance(55000);
assert.match(idle.text('wab-msg'), /Time|luck/);
assert.equal(idle.timers.size, 0, 'The base countdown still ends the game');
assert.equal(idle.module.getHighScore().score, 0);
console.log('Whac-A-Bug: difficulty progression, time bonuses, single-hit scoring, replay, and cleanup passed.');
