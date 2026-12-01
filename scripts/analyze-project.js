const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function runNpm(args) {
  const npmCli = process.env.npm_execpath || path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
  const useCli = fs.existsSync(npmCli);
  return spawnSync(useCli ? process.execPath : 'npm', useCli ? [npmCli, ...args] : args, {
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
    timeout: 60000,
  });
}

function readJsonResult(result) {
  if (result.error) throw result.error;
  if (result.signal) throw new Error(`Command terminated by ${result.signal}`);
  const document = JSON.parse(result.stdout);
  if (!document || typeof document !== 'object' || Array.isArray(document)) throw new Error('Expected a JSON object');
  if (document.error) throw new Error(document.error.summary || document.error.message || JSON.stringify(document.error));
  return document;
}

function analyze({ focus = 'all', root = path.resolve(__dirname, '..'), run = runNpm } = {}) {
  const requested = new Set(focus.split(',').map(value => value.trim()).filter(Boolean));
  const names = ['security', 'dependencies', 'ux', 'workflows'];
  for (const name of requested) {
    if (name !== 'all' && !names.includes(name)) throw new Error(`Unknown analysis focus: ${name}`);
  }
  if (!requested.size) throw new Error('Select at least one analysis focus');
  const checks = [];
  for (const name of names) {
    if (!requested.has('all') && !requested.has(name)) {
      checks.push({ name, status: 'not run', detail: 'Not selected.' });
      continue;
    }
    try {
      if (name === 'security') {
        const result = run(['audit', '--json']);
        const audit = readJsonResult(result);
        const count = audit.metadata?.vulnerabilities?.total;
        if (![0, 1].includes(result.status) || !Number.isInteger(count) || count < 0) {
          throw new Error(`npm audit did not return a valid vulnerability result (exit ${result.status})`);
        }
        checks.push({ name, status: count ? 'findings' : 'passed', detail: `npm audit reported ${count} dependency vulnerabilities.`, blocking: count > 0 });
      } else if (name === 'dependencies') {
        const result = run(['outdated', '--json']);
        const outdated = readJsonResult(result);
        if (![0, 1].includes(result.status)) throw new Error(`npm outdated exited ${result.status}`);
        const count = Object.keys(outdated).length;
        checks.push({ name, status: count ? 'findings' : 'passed', detail: `${count} packages have newer versions; this is advisory.` });
      } else if (name === 'ux') {
        const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
        const missing = [
          ['viewport metadata', /name=["']viewport["']/i],
          ['ARIA attributes', /aria-label(?:ledby)?=/i],
          ['image alt attributes', /\balt=/i],
        ].filter(([, pattern]) => !pattern.test(html)).map(([label]) => label);
        checks.push({ name, status: missing.length ? 'findings' : 'passed', detail:
          `Static HTML presence checks only. ${missing.length ? 'Missing: ' + missing.join(', ') : 'Checked attributes are present'}. This does not establish WCAG compliance or usability.` });
      } else {
        const files = fs.readdirSync(path.join(root, '.github/workflows')).filter(file => /\.ya?ml$/i.test(file));
        checks.push({ name, status: 'passed', detail: `Workflow file inventory: ${files.join(', ') || '(none)'}. Workflow execution and deployment behavior were not evaluated by this inventory.` });
      }
    } catch (error) {
      checks.push({ name, status: 'failed', detail: error.message, blocking: true });
    }
  }
  return checks;
}

function renderReport(checks) {
  return '# Project analysis\n\nGenerated: ' + new Date().toISOString() + '\n\n' +
    checks.map(check => `- **${check.name}: ${check.status}** — ${check.detail.replace(/[\r\n]+/g, ' ')}`).join('\n') +
    '\n\nSecret detection, license compliance, browser accessibility, and deployment validation were not run by this script. Build and test outcomes are reported separately by the workflow.\n';
}

if (require.main === module) {
  try {
    const checks = analyze({ focus: process.env.ANALYSIS_FOCUS || 'all' });
    const report = renderReport(checks);
    fs.mkdirSync('analysis-output', { recursive: true });
    fs.writeFileSync('analysis-output/report.md', report);
    fs.writeFileSync('analysis-output/results.json', JSON.stringify(checks, null, 2) + '\n');
    console.log(report);
    if (checks.some(check => check.blocking)) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { analyze, renderReport };
