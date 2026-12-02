const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '../server/games/public');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');

// Execute the actual scoring functions with controlled elapsed time and game state.
function extract(source, name) {
  const match = new RegExp('(^[ \\t]*)function ' + name + '\\(', 'm').exec(source);
  assert(match, name);
  const end = source.indexOf('\n' + match[1] + '}', match.index);
  return source.slice(match.index, end + match[1].length + 2);
}
function scoring(file, name, values) {
  const context = vm.createContext({ Math, Date: { now: () => context.now }, now: 100000, ...values });
  vm.runInContext(extract(read(file), name), context);
  return context;
}

const hangman = scoring('js/game-hangman.js', 'roundScore', {
  _word: 'DEADLINE', _guessed: new Set('DEAL'), _wrong: 0, MAX_WRONG: 6, _startedAt: 90000,
});
const fastWord = hangman.roundScore(true);
hangman.now += 250;
assert(hangman.roundScore(true) < fastWord, 'Hangman distinguishes subsecond completion times');
hangman.now = 90000; hangman._wrong = 1;
assert(hangman.roundScore(true) < fastWord, 'One more wrong guess outweighs the speed bonus');
assert(hangman.roundScore(false) > 0 && hangman.roundScore(false) < 1000, 'Correct letters earn partial credit below a win');

const code = scoring('js/game-code-breaker.js', 'roundScore', {
  _history: [{ feedback: { black: 2, white: 1 } }], MAX_ATTEMPTS: 10, _startedAt: 90000,
});
const fastCode = code.roundScore(true);
code.now += 100;
assert(code.roundScore(true) < fastCode, 'Code Breaker distinguishes subsecond solutions');
code._history.push({ feedback: { black: 3, white: 0 } }); code.now = 90000;
assert(code.roundScore(true) < fastCode, 'One more attempt outweighs the entire speed bonus');
assert.equal(code.roundScore(false), 300, 'Partial credit uses the best feedback, not repeated guesses');

const search = scoring('js/game-wordsearch.js', 'roundScore', { _found: new Set(['CHORES', 'ALERTS']), _startedAt: 90000 });
const fastSearch = search.roundScore(true);
search.now += 100;
assert.equal(search.roundScore(true), fastSearch - 1, 'Word Search distinguishes tenths of a second');
const partialSearch = search.roundScore(false);
search.now += 1000000;
assert.equal(search.roundScore(true), partialSearch, 'The completion time bonus never goes negative');
search._found.add('CHAMELEON');
assert.equal(search.roundScore(false) - partialSearch, 1090, 'Longer words add difficulty points');

const whac = scoring('js/game-whac-a-bug.js', 'hitPoints', { difficultyStep: () => 0 });
const cell = { spawnedAt: 100000, duration: 1800 };
const immediateHit = whac.hitPoints({ id: 'bug', points: 10 }, cell);
whac.now += 100;
assert(whac.hitPoints({ id: 'bug', points: 10 }, cell) < immediateHit, 'Faster bug reactions earn more');
whac.difficultyStep = () => 5;
assert(whac.hitPoints({ id: 'bug', points: 10 }, cell) > immediateHit, 'Later difficulty adds points');
assert.equal(whac.hitPoints({ id: 'error', points: -100 }, cell), -100, 'Hazards never receive positive bonuses');

const secondSource = read('js/game-secondlook.js');
const second = scoring('js/game-secondlook.js', 'scoreCorrect', {
  SCORE: vm.runInNewContext('(' + secondSource.match(/var SCORE = (\{[\s\S]*?\});/)[1] + ')'),
  currentLevel: () => ({ findSeconds: 18 }),
});
function detailAt(time) {
  second.state = { score: 0, roundScore: 0, roundFound: 0, totalFound: 0, foundChangeIds: {}, findStartedAt: 10000 };
  second.scoreCorrect({ kind: 'detail', id: 'title' }, 0, time);
  return second.state.score;
}
assert(detailAt(12000) > detailAt(12100), 'Second Look gradually rewards response speed');
assert(Math.abs(detailAt(12999) - detailAt(13001)) <= 1, 'The old three-second scoring cliff is gone');
assert.equal(detailAt(40000), 1000, 'Late correct details keep base points');

const signal = scoring('js/game-signal-sprint.js', 'scoreForCurrentChallenge', {
  currentAnswer: 'ABC', level: 1, replaysLeft: 2, streak: 3, speedUnit: () => 120, answerReadyAt: 99000,
});
const fastSignal = signal.scoreForCurrentChallenge();
signal.now += 100;
assert(signal.scoreForCurrentChallenge() < fastSignal, 'Signal Sprint rewards actual response time after playback');
signal.answerReadyAt = 0;
assert(signal.scoreForCurrentChallenge() < fastSignal, 'No response bonus is earned before playback finishes');

const labyrinthSource = read('labyrinth/labyrinth.html');
const CFG = Object.fromEntries(['SCORE_LEVEL_BASE', 'SCORE_LEVEL_SCALE', 'SCORE_TIME_MULT', 'SCORE_LIFE_BONUS'].map(key => [key, Number(labyrinthSource.match(new RegExp(key + ': (\\d+)'))[1])]));
const maze = scoring('labyrinth/labyrinth.html', 'levelClearBonus', { CFG });
assert(maze.levelClearBonus(1, 10.35, 3) > maze.levelClearBonus(1, 10.25, 3), 'Labyrinth uses fractional remaining seconds');
vm.runInContext(extract(labyrinthSource, 'speedClearBonus'), maze);
maze.timerFromOptimalRoute = () => 120;
maze.clamp = (value, min, max) => Math.max(min, Math.min(max, value));
assert(maze.speedClearBonus(1, 90) > maze.speedClearBonus(1, 90.1), 'Labyrinth speed mode distinguishes close clear times');

for (const value of [fastWord, fastCode, fastSearch, partialSearch, immediateHit, detailAt(12000), fastSignal, maze.levelClearBonus(1, 10.35, 3)]) {
  assert(Number.isInteger(value) && value >= 0 && value <= 1000000000, 'Scores remain compatible with the shared leaderboard');
}
console.log('All seven arcade games: finer timing, accuracy priority, partial credit, difficulty bonuses, and integer scores passed.');
