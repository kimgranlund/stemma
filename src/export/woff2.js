// Fonts packed for a website (WOFF2, issue #1197; docs/design/stemma-project-folder.md, "Web fonts (WOFF2)").
//
//   startWoff2()                -> the encoder, started on first use; refused with what to do when it does not start
//   packWoff2(bytes)            -> the .woff2 of an .otf or .ttf
//   unpackWoff2(bytes)          -> the .otf or .ttf in a .woff2
//   isWoff2(bytes), woff2Name(fileName), webNames(value, fileNames)
//
// The encoder is Google's, as WebAssembly, in one file of 1 MB (src/vendor/woff2-encoder/), so it is imported here
// when a font is first packed or unpacked, and nowhere else.

/** What a started encoder says of anything it cannot pack. */
const REFUSED = 'Failed to compress the font data.';

/** @type {Promise<typeof import('../vendor/woff2-encoder/index.js')> | null} */
let encoder = null;

/** Import the encoder and see that it runs: four bytes that are no font are refused by a started one, in its own words. */
async function start() {
  let why;
  try {
    const module = await import('../vendor/woff2-encoder/index.js');
    why = await module.compress(new Uint8Array(4)).then(() => null, (/** @type {unknown} */ err) => err);
    if (why === null || (why instanceof Error && why.message === REFUSED)) return module;
  } catch (err) { why = err; }
  const said = (why instanceof Error ? why.message : String(why)).replace(/\.$/, '');
  throw new Error(`The WOFF2 encoder did not start (${said}), so no web font can be packed or read. Open Stemma again to start it anew. The same export without --woff2 works.`);
}

/** The encoder, started once: one that did not start is refused at once until Stemma is opened again. */
export const startWoff2 = () => (encoder ??= start());

/** @param {Uint8Array} bytes an .otf or .ttf */
export async function packWoff2(bytes) {
  const { compress } = await startWoff2();
  // The encoder has one sentence for every fault, so this says what to do.
  try { return await compress(bytes); } catch { throw new Error('the WOFF2 encoder could not pack it. Export it without --woff2, and send the problem report.'); }
}

/** @param {Uint8Array} bytes a .woff2 */
export async function unpackWoff2(bytes) {
  const { decompress } = await startWoff2();
  try { return await decompress(bytes); } catch { throw new Error('This .woff2 file cannot be unpacked: it is damaged, or not a font.'); }
}

/** @param {Uint8Array} bytes */
export const isWoff2 = (bytes) => bytes[0] === 0x77 && bytes[1] === 0x4f && bytes[2] === 0x46 && bytes[3] === 0x32; // wOF2

/** A font's file name when it is packed. @param {string} fileName */
export const woff2Name = (fileName) => fileName.replace(/\.[ot]tf$/i, '.woff2');

/**
 * A plan, a note or a list with these files named as they are when packed. A name counts where it stands on its own: not at
 * the end of a longer one ("Long-VF.ttf"), nor in quotes, which hold a name as the designspace has it.
 * @template T @param {T} value @param {string[]} fileNames @returns {T}
 */
export function webNames(value, fileNames) {
  const names = [...new Set(fileNames)].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!names.length) return value;
  const alone = new RegExp(`(?<=^|[\\s(])(?:${names.join('|')})(?=$|[\\s:;,.)])`, 'g');
  /** @param {unknown} v @returns {unknown} */
  const of = (v) => {
    if (typeof v === 'string') return v.replace(alone, woff2Name);
    if (Array.isArray(v)) return v.map(of);
    return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, of(x)])) : v;
  };
  return /** @type {T} */ (of(value));
}
