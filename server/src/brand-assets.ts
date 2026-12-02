import fs from 'fs';
import path from 'path';
import type { BrandProfile } from './branding';

const publicDir = path.join(__dirname, '..', '..', 'public');
const sources = new Map<string, string>();

// The original source documents are templates, rendered before sending HTML.
// No DOM rewriting, global product-name substitution or second copy of the app.
export function renderBrandAsset(filename: string, brand: BrandProfile): string {
  let source = sources.get(filename);
  if (source === undefined) {
    source = fs.readFileSync(filename.startsWith('games/')
      ? path.join(__dirname, '..', 'games', 'public', filename.slice(6))
      : path.join(publicDir, filename), 'utf8');
    sources.set(filename, source);
  }
  const values: Record<string, string> = {
    NAME: brand.name, ID: brand.id, URL: brand.canonicalUrl,
    DESCRIPTION: brand.description, TAGLINE: brand.tagline,
    HOMEPAGE_LINK: brand.homepage === 'marketing' ? '<a href="/">Back to homepage</a>' : '',
  };
  return source.replace(/__BRAND_(NAME|ID|URL|DESCRIPTION|TAGLINE|HOMEPAGE_LINK)__/g, (_match, key: string) => values[key]);
}

// Omit administrator markup and implementation for ordinary accounts. Keep the
// empty view container because shared navigation toggles every view by its ID.
export function renderApplication(brand: BrandProfile, isAdmin: boolean): string {
  const source = renderBrandAsset('index.html', brand);
  if (isAdmin) return source;
  const adminPage = /<!-- ===== ADMIN PAGE ===== -->[\s\S]*?(?=<div id="progressPage")/;
  const adminScript = /\/\/ ========== Admin Panel ==========[\s\S]*?(?=\/\/ ========== Notifications ==========)/;
  if (!adminPage.test(source) || !adminScript.test(source)) {
    throw new Error('Application template is missing administrator section boundaries');
  }
  return source
    .replace(adminPage, '<div id="adminPage" class="view hidden"></div>\n  ')
    .replace(adminScript, '');
}
