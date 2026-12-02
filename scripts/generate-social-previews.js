// Rebuild the two PNG sharing cards from their editable HTML source.
// Usage: node scripts/generate-social-previews.js [path-to-chrome-or-edge]
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { execFileSync } = require('node:child_process');

const browser = process.argv[2] || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium', '/usr/bin/google-chrome',
].find(file => fs.existsSync(file));
if (!browser) throw new Error('Pass the path to Chrome or Edge.');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'taskit-social-'));
const source = fs.readFileSync(path.join(__dirname, 'social-preview.html'), 'utf8');
const cards = [
  { file: 'og-image.png', NAME: 'TaskIt!', DOMAIN: 'taskit.jahosi.co.uk',
    HEADLINE: 'Your tasks are still here.',
    DESCRIPTION: 'Sign in to your existing account, or discover our new brand, TaskWhack!.' },
  { file: 'taskwhack-og-image.png', NAME: 'TaskWhack!', DOMAIN: 'taskwhack.com',
    HEADLINE: 'Get things done. Level up together.',
    DESCRIPTION: 'Organise your day, share the work, and turn completed tasks into XP, achievements and friendly competition.' },
];
try {
  for (const card of cards) {
    const html = source.replace(/__(NAME|DOMAIN|HEADLINE|DESCRIPTION)__/g, (_, key) => card[key]);
    const input = path.join(temporary, card.file + '.html');
    fs.writeFileSync(input, html);
    execFileSync(browser, [
      '--headless', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
      '--no-default-browser-check', '--window-size=1200,630', '--force-device-scale-factor=1',
      '--user-data-dir=' + path.join(temporary, card.file + '-profile'),
      '--screenshot=' + path.resolve(__dirname, '../public', card.file),
      pathToFileURL(input).href,
    ], { stdio: 'ignore', timeout: 30000, windowsHide: true });
    console.log('Generated public/' + card.file);
  }
} finally {
  // This exact directory was created by mkdtemp above, outside the repository.
  fs.rmSync(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
