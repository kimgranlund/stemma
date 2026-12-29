// The picture a shared link shows, src/ui/share-card.png: what it is drawn from, and how to tell that the file is still
// that picture (scripts/build-texts.mjs --check). scripts/make-share-card.cjs draws it in a browser.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { crc32 } from 'node:zlib';
import { logo } from '../design-system/identity.js';

const root = new URL('../', import.meta.url);
export const CARD = 'src/ui/share-card.png';
export const SIZE = { width: 1200, height: 630 };
/** The name of the PNG text that says what the picture was made from. */
const KEY = 'stemma';

const esc = (/** @type {string} */ s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);

/** The page that is the picture: the logo of the design guide and the line of src/ui/product.json, in Paper Mono. @param {{ card: { line: string } }} product */
export function cardPage(product) {
  const font = readFileSync(new URL('src/vendor/paper-mono/PaperMono-wght.woff2', root)).toString('base64');
  return `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: "Paper Mono"; src: url(data:font/woff2;base64,${font}) format("woff2"); font-weight: 100 800; }
body { margin: 0; width: ${SIZE.width}px; height: ${SIZE.height}px; background: #f8f2e4; color: #161815; display: grid; align-content: center; justify-items: center; gap: 56px; }
svg { width: 760px; height: 256px; display: block; }
p { margin: 0; font: 500 40px/1 "Paper Mono"; }
</style>${logo('poster')}<p>${esc(product.card.line)}</p>`;
}

const hash = (/** @type {string | Uint8Array} */ x) => createHash('sha256').update(x).digest('hex').slice(0, 32);

/** The parts of a PNG. @param {Uint8Array} png @returns {{ type: string, data: Uint8Array }[]} */
function chunks(png) {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength), out = [];
  for (let at = 8; at + 12 <= png.length;) {
    const length = view.getUint32(at);
    out.push({ type: String.fromCharCode(...png.subarray(at + 4, at + 8)), data: png.subarray(at + 8, at + 8 + length) });
    at += length + 12;
  }
  return out;
}
const pixelsOf = (/** @type {Uint8Array} */ png) => Buffer.concat(chunks(png).filter((c) => c.type === 'IHDR' || c.type === 'IDAT').map((c) => c.data));
const markOf = (/** @type {Uint8Array} */ png, /** @type {any} */ product) => `${KEY}\0${hash(cardPage(product))} ${hash(pixelsOf(png))}`;

/** The picture with a note of what it was made from and of its own pixels. @param {Uint8Array} png @param {any} product */
export function signed(png, product) {
  const body = Buffer.from(`tEXt${markOf(png, product)}`, 'latin1'), length = Buffer.alloc(4), crc = Buffer.alloc(4), at = png.length - 12;
  length.writeUInt32BE(body.length - 4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([png.subarray(0, at), length, body, crc, png.subarray(at)]);
}

/** What is wrong with the picture, or null: one drawn from another text, logo or font, or changed since. @param {Uint8Array | null} png @param {any} product */
export function cardProblem(png, product) {
  const again = 'run node scripts/make-share-card.cjs';
  if (!png) return `missing ${CARD}: ${again}`;
  const [was, pixels] = Buffer.from(chunks(png).find((c) => c.type === 'tEXt')?.data ?? []).toString('latin1').split('\0')[1]?.split(' ') ?? [];
  if (was !== hash(cardPage(product))) return `stale ${CARD}: its line, the logo or the font has changed; ${again}`;
  return pixels === hash(pixelsOf(png)) ? null : `${CARD} was changed by hand; ${again}`;
}
