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
  };
  return source.replace(/__BRAND_(NAME|ID|URL|DESCRIPTION|TAGLINE)__/g, (_match, key: string) => values[key]);
}
