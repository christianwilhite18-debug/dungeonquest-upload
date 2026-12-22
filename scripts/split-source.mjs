#!/usr/bin/env node
// One-time conversion: rebuilds the DungeonQuest V150 web source from the
// split parts in this repository.
//
//   node scripts/split-source.mjs            # writes ./app
//   node scripts/split-source.mjs --out DIR  # writes DIR instead
//
// Needs Node.js 18+ and no npm packages.
//
// What it does:
//   1. Joins dungeonquest_v150.part01..partNN in order and checks the SHA-256
//      against the original single-file source.
//   2. Moves every embedded base64 image and audio clip into
//      public/assets/<hash>.<ext> and points the code at that file.
//   3. Moves the <style> blocks into src/style.css.
//   4. Moves the inline <script> into public/game.js (a classic script, so the
//      inline onclick handlers in the markup keep working).
//   5. Writes what is left of the page to index.html.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const EXPECTED_SHA256 = '8f441a780c4a86245a64c7ba2e8fe988260573c864232f61c4e50d70b63fdec0';
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outFlag = process.argv.indexOf('--out');
const OUT = outFlag > -1 ? resolve(process.argv[outFlag + 1]) : join(REPO, 'app');

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

// 1. Join the parts and verify.
const parts = readdirSync(REPO)
  .filter((f) => /^dungeonquest_v150\.part\d+$/.test(f))
  .sort();
if (parts.length === 0) throw new Error('No dungeonquest_v150.partNN files found in ' + REPO);
const joined = Buffer.concat(parts.map((f) => readFileSync(join(REPO, f))));
const digest = sha256(joined);
if (digest !== EXPECTED_SHA256) {
  throw new Error(`Checksum mismatch: got ${digest}, expected ${EXPECTED_SHA256}. Are all parts present and unmodified?`);
}
console.log(`Joined ${parts.length} parts (${joined.length} bytes), checksum OK.`);

// Start from an empty output tree.
rmSync(OUT, { recursive: true, force: true });
const assetDir = join(OUT, 'public', 'assets');
mkdirSync(assetDir, { recursive: true });
mkdirSync(join(OUT, 'src'), { recursive: true });

let html = joined.toString('utf8');

// 2. Embedded images and audio -> files.
const MIME_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'audio/wav': 'wav',
  'audio/ogg': 'ogg',
};
const uniqueAssets = new Set();
let assetRefs = 0;
html = html.replace(/data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)/g, (_uri, mime, b64) => {
  const ext = MIME_EXT[mime];
  if (!ext) throw new Error('Unexpected embedded type: ' + mime);
  const bytes = Buffer.from(b64, 'base64');
  const name = sha256(bytes).slice(0, 16) + '.' + ext;
  if (!uniqueAssets.has(name)) {
    writeFileSync(join(assetDir, name), bytes);
    uniqueAssets.add(name);
  }
  assetRefs++;
  return '/assets/' + name;
});
console.log(`Assets: ${assetRefs} references, ${uniqueAssets.size} unique files in public/assets/.`);

// 3. Style blocks -> src/style.css.
const styleBlocks = [...html.matchAll(/<style([^>]*)>([\s\S]*?)<\/style>/g)];
const css = styleBlocks
  .map((m, i) => {
    const attrs = m[1].trim();
    return `/* --- style block ${i + 1}${attrs ? ' (' + attrs + ')' : ''} --- */\n${m[2].trim()}\n`;
  })
  .join('\n');
html = html.replace(/<style([^>]*)>[\s\S]*?<\/style>/g, '');
writeFileSync(join(OUT, 'src', 'style.css'), css);
console.log(`Styles: ${styleBlocks.length} blocks -> src/style.css.`);

// 4. Inline script -> public/game.js.
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
if (scripts.length !== 1) throw new Error(`Expected one inline script, found ${scripts.length}`);
const js = scripts[0][1];
html = html.replace(/<script>[\s\S]*?<\/script>/g, '');
writeFileSync(join(OUT, 'public', 'game.js'), js);
console.log(`Script: ${js.length} characters -> public/game.js.`);

// 5. Page -> index.html, wired to the new files.
if (!html.includes('<title>')) throw new Error('No <title> found to anchor the stylesheet link');
html = html.replace('<title>', '<link rel="stylesheet" href="/src/style.css"><title>');
const endTag = html.lastIndexOf('</html>');
if (endTag === -1) throw new Error('No closing </html> found');
html = html.slice(0, endTag) + '<script src="/game.js"></script>\n' + html.slice(endTag);
writeFileSync(join(OUT, 'index.html'), html);
console.log(`Page: ${html.length} characters -> index.html.`);
console.log(`Done. Output in ${OUT}`);
