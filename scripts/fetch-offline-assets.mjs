// One-time download of the fonts and icon sprites the offline map style needs, into offline/.
// Source: https://github.com/protomaps/basemaps-assets (fonts: SIL Open Font License; sprites: CC0/BSD).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'offline');
const BASE = 'https://protomaps.github.io/basemaps-assets';
const FONTS = ['Noto Sans Regular', 'Noto Sans Medium', 'Noto Sans Italic'];
// Latin, Latin extended, Greek/Cyrillic and general punctuation cover US place and road names.
const RANGES = ['0-255', '256-511', '512-767', '768-1023', '1024-1279', '8192-8447'];
const SPRITES = ['dark.json', 'dark.png', 'dark@2x.json', 'dark@2x.png'];

async function get(url, dest) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
}

for (const f of FONTS) for (const r of RANGES) {
  await get(`${BASE}/fonts/${encodeURIComponent(f)}/${r}.pbf`, join(root, 'fonts', f, `${r}.pbf`));
}
for (const s of SPRITES) await get(`${BASE}/sprites/v4/${s}`, join(root, 'sprites', s));
console.log('offline/: fonts and sprites ready');
