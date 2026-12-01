const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const files = fs.readdirSync(__dirname).filter(file => /^test-.*\.js$/.test(file)).sort();
let failures = 0;
for (const file of files) {
  console.log(`\nRunning ${file}`);
  const result = spawnSync(process.execPath, [path.join(__dirname, file)], { stdio: 'inherit' });
  if (result.error) console.error(result.error);
  if (result.status !== 0) failures++;
}
console.log(`\n${files.length - failures}/${files.length} test scripts passed.`);
if (failures) process.exitCode = 1;
