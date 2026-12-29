// The fonts whose packing test/woff2.test.js and scripts/make-woff2-fixture.py hold to one digest: one of each format, of the
// five-master fixture, built below the store at a fixed date. `node test/fixtures/woff2Fonts.mjs OUT` writes each plain and packed.
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readSources } from '../../src/store/ufo.js';
import { compileFonts } from '../../src/export/compile.js';
import { compileVariable } from '../../src/export/variable.js';
import { packWoff2 } from '../../src/export/woff2.js';

const FIXTURE = fileURLToPath(new URL('./export', import.meta.url));

/** @returns {Promise<{ name: string, bytes: Uint8Array }[]>} */
export async function woff2Fonts() {
  const files = (await readdir(FIXTURE, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
  const tree = new Map(await Promise.all(files.map(async (p) => /** @type {const} */ ([`src/${relative(FIXTURE, p).split(sep).join('/')}`, new Uint8Array(await readFile(p))]))));
  const { font } = readSources(tree, 'src/Exp.designspace'), now = Date.UTC(2026, 11, 28), from = { tree, srcDir: 'src', now };
  const out = [];
  for (const format of /** @type {const} */ (['otf', 'ttf'])) {
    // Overlaps are kept, so the TrueType one has glyphs marked OVERLAP_SIMPLE, which WOFF2 keeps in a stream of its own.
    const { fonts } = await compileFonts(font, { format, only: 'Regular', keepOverlaps: true, ...from });
    out.push({ name: `static.${format}`, bytes: fonts[0].bytes });
  }
  for (const flavor of /** @type {const} */ (['ttf', 'cff'])) {
    const r = await compileVariable(font, { flavor, ...from });
    out.push({ name: `variable.${flavor === 'cff' ? 'otf' : 'ttf'}`, bytes: r.font.bytes });
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const { name, bytes } of await woff2Fonts()) {
    await writeFile(join(process.argv[2], name), bytes);
    await writeFile(join(process.argv[2], `${name}.woff2`), await packWoff2(bytes));
  }
}
