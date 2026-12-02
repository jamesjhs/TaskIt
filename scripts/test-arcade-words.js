const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '../server/games/public/js');

function extract(source, name) {
  const start = source.indexOf('  function ' + name + '(');
  assert(start >= 0, name);
  return source.slice(start, source.indexOf('\n  }', start) + 4);
}

for (const [file, bank] of [['game-hangman.js', 'WORDS'], ['game-wordsearch.js', 'WORD_POOL']]) {
  const source = fs.readFileSync(path.join(root, file), 'utf8');
  const pool = vm.runInNewContext(source.match(new RegExp('const ' + bank + ' = (\\[[\\s\\S]*?\\n  \\]);'))[1]);
  assert(pool.length >= 250, file + ' has an expanded word bank');
  assert.equal(new Set(pool).size, pool.length, file + ' has no duplicate entries');
  assert(pool.every(word => /^[A-Z]{4,10}$/.test(word)), file + ' only contains 4–10-letter words');
  let seed = 123456789;
  const math = Object.assign(Object.create(Math), { random: () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  } });
  const context = vm.createContext({ Math: math });
  vm.runInContext(extract(source, 'pickWord'), context);
  const counts = Array(7).fill(0);
  const samples = 30000;
  for (let i = 0; i < samples; i++) counts[context.pickWord(pool).length - 4]++;
  [1, 6, 24, 38, 24, 6, 1].forEach((percent, index) => {
    assert(Math.abs(counts[index] / samples * 100 - percent) < 1, file + ': bell-curve frequency for length ' + (index + 4));
  });
  assert((counts[2] + counts[3] + counts[4]) / samples > 0.84, 'The majority of selections are 6–8 letters');

  if (bank === 'WORD_POOL') {
    vm.runInContext(extract(source, 'pickWords') + '\n' + extract(source, 'buildGrid'), context);
    context.GRID_SIZE = 10;
    context.ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    context.DIRECTIONS = [[0,1], [0,-1], [1,0], [-1,0], [1,1], [1,-1], [-1,1], [-1,-1]];
    for (let round = 0; round < 1000; round++) {
      const words = context.pickWords(pool, 6);
      assert.equal(words.length, 6);
      assert.equal(new Set(words).size, 6, 'Each round has six unique targets');
      context._targetWords = words;
      const grid = context.buildGrid();
      for (const word of words) {
        assert(grid.some((row, r) => row.some((_, c) => context.DIRECTIONS.some(([dr, dc]) =>
          [...word].every((letter, index) => grid[r + index * dr]?.[c + index * dc] === letter)))), word + ' must be findable');
      }
    }
    assert.equal(context.pickWords(['DAWN', 'GARDEN'], 6).length, 2, 'Depleted length buckets are handled without duplicates');
  }
  console.log(file + ': ' + pool.length + ' unique words; 4–10-letter bounds and seven-centred selection passed.');
}
