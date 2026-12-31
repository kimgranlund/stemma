// Files built from a saved project for the person: the .stemma.zip, the UFO zip, a .glyphs file or
// package, OpenType fonts with a receipt for each, and a sample compared against a build's bytes.
// Split from store.js; each function gets what one project folder of the store hands over (outgoingTree), never the session.

import { createMemoryFS } from './fs.js';
import { loadProject } from './project.js';
import { refuseDamage } from './unreadable.js';
import { originalsNotes, isOriginals } from './originals.js';
import { importNotes } from './importNotes.js';
import { zipTree } from './zip.js';
import { join, dirname, toText } from '../formats/filePaths.js';
import { drawOutSmart } from '../core/smart.js';
import { writeGlif, glyphSourceMaster } from './glif.js';
import { writeGlyphs } from './glyphsApp/writeGlyphs.js';
import { writePackage } from './glyphsApp/package.js';
import { compileFonts } from '../export/compile.js';
import { EXPORT_FORMATS } from '../export/formats.js';
import { startWoff2, packWoff2, unpackWoff2, isWoff2, woff2Name, webNames } from '../export/woff2.js';
import { compileVariable } from '../export/variable.js';
import { variableFontPlan, compileVariableFonts } from '../export/variableFonts.js';
import { compareSample } from '../export/proof.js';
import { digestOf } from '../core/digest.js';
import { exportTargets } from '../export/sources.js';
import { derivedTargets, drawnItalicWord, italicFilePart } from '../export/derive.js';
import { defaultMasterOf } from '../core/model.js';
import { postscriptName } from '../core/styleMap.js';
import { ownIdAmong } from './masterIds.js';
/** @import { Font } from '../core/types.js' */
/** What a project hands over (project.js, outgoingTree). @typedef {{ tree: Map<string, Uint8Array>, root: string | null }} Outgoing */

/** What to do instead where a zip of a whole project has no room. */
const LINK = '. In Chrome or Edge, link a folder for saving instead: it has no such limit. Firefox and Safari cannot link a folder, so there the project has to be made smaller';

/** A family's name as a file can have it on macOS and Windows, or null where a letter or a digit of it has nothing left (Ærø, Шрифт) or nothing is. @param {string} family */
export function familyFileName(family) {
  if ([...family].some((c) => /[\p{L}\p{N}]/u.test(c) && !postscriptName(c))) return null;
  return postscriptName(family).replace(/[\\:*?"|]/g, '').replace(/^\.+|\.+$/g, '') || null;
}

/** What the name of a zip of fonts, and of the folder in it, starts with: the family's name, or the project's (name) where a file cannot have it. A family drawn as an italic says so, as its upright is another project of the same family; not where the name says it. @param {Font} font @param {string} name */
const fontSetName = (font, name) => { const set = familyFileName(font.familyName ?? '') ?? name; return `${set}${italicFilePart(`${font.familyName} ${set}`, drawnItalicWord(font))}`; };

/** A font as the builders in src/export/ return it. @typedef {{ bytes: Uint8Array<ArrayBuffer>, fileName: string, target?: { id?: string, styleName?: string }, hinted?: boolean }} BuiltFont */

/** A receipt for each built font: its file name, the SHA-256 of its exact bytes and the target it came from. @param {BuiltFont[]} fonts @param {string} format @param {boolean} woff2 */
async function buildsOf(fonts, format, woff2) {
  return Promise.all(fonts.map(async (f) => ({ fileName: f.fileName, digest: await digestOf(f.bytes), targetId: f.target?.id ?? null, styleName: f.target?.styleName ?? null, format, ...(f.hinted ? { hinted: true } : {}), ...(woff2 ? { woff2: true } : {}), bytes: f.bytes })));
}

/** A font this large, in bytes, takes the encoder long enough to say so. */
const LARGE = 5_000_000;

/**
 * What an export hands over of the fonts it built: packed first when they are for a website (woff2), then a receipt for
 * each, and a zip when there is more than one. A font that cannot be packed counts as one that was not built,
 * named by its style, and a variable font, whose target is the default master, by its file.
 * @param {BuiltFont[]} built @param {{ format: string, woff2: boolean, name: string, failed: { font: string, reason?: string }[], notes: string[] }} parts
 */
export async function handOver(built, { format, woff2, name, failed, notes }) {
  if (woff2) {
    const names = built.map((f) => f.fileName), packed = [];
    const large = built.filter((f) => f.bytes.length > LARGE).map((f) => `${f.fileName} is ${(f.bytes.length / 1e6).toFixed(1)} MB before it is packed, and packing a font that large takes many seconds.`);
    [failed, notes] = [[...failed], [...notes, ...large]];
    for (const f of built) {
      try { packed.push({ ...f, fileName: woff2Name(f.fileName), bytes: await packWoff2(f.bytes) }); }
      catch (err) { failed.push({ font: (EXPORT_FORMATS[format].variable ? null : f.target?.styleName) ?? woff2Name(f.fileName), reason: /** @type {Error} */ (err).message }); }
    }
    if (!packed.length) throw new Error(`export ${format}: no font was built. ${failed.map((f) => `${f.font}: ${f.reason}`).join(' ')}`);
    [built, notes] = [packed, webNames(notes, names)];
  }
  const said = { fonts: built.map((f) => f.fileName), builds: await buildsOf(built, format, woff2), failed, notes: [...failed.map((f) => `Not built: ${f.font}: ${f.reason}`), ...notes] };
  if (built.length === 1) return { bytes: built[0].bytes, fileName: built[0].fileName, files: null, ...said };
  const folder = `${name}-${format}${woff2 ? '-woff2' : ''}`, out = new Map(built.map((f) => [join(folder, f.fileName), f.bytes]));
  return { bytes: await zipTree(out), fileName: `${folder}.zip`, files: out.size, ...said };
}

/**
 * The project as a .stemma.zip (cache/ left out). notes says what its originals/ lets whoever gets it read.
 * @param {Outgoing} outgoing
 * @param {string} projectId
 */
export async function zipProject({ tree, root }, projectId) {
  return { bytes: await zipTree(tree, { instead: LINK }), fileName: `${root ?? projectId}.zip`, notes: originalsNotes(tree) };
}

/** @typedef {{ format?: string, options?: { only?: string, masters?: boolean, keepOverlaps?: boolean, omitSkipped?: boolean, autohint?: boolean, woff2?: boolean }, strict?: boolean }} ExportRequest */

/**
 * A file to hand to the person, built from the saved project:
 *   zip     the .stemma folder as a .stemma.zip (cache/ left out)
 *   ufo     the designspace and its UFOs only, as Family-ufo.zip, for fontmake and other UFO tools
 *   glyphs         a Glyphs 3 .glyphs file (src/store/glyphsApp/writeGlyphs.js)
 *   glyphspackage  the same as a Glyphs 3 package folder, Name.glyphspackage, in a zip
 * Returns { bytes, fileName, files }, and for UFOs and .glyphs brought: what the import left out of the font the project was made from (importNotes.js).
 * strict: for a CI run, refuse what is built from a font whose files are damaged (refuseDamage). A zip, and a UFO that is
 * not drawn on, are the files' own text, so they still have it as it was written.
 * @param {() => Promise<Outgoing>} read asked once
 * @param {string} projectId
 * @param {ExportRequest} req
 */
export async function buildExportFile(read, projectId, req) {
  try { return await buildFile(read, projectId, req); } catch (err) {
    // The build refuses two fonts of one name before they are packed, and names the file it would have packed.
    if (req.options?.woff2 && err instanceof Error) err.message = err.message.replace(/(?<=would both be written as .+)\.[ot]tf(?=; |\. )/g, '.woff2');
    throw err;
  }
}

/** @param {() => Promise<Outgoing>} readOutgoing @param {string} projectId @param {ExportRequest} req */
async function buildFile(readOutgoing, projectId, { format = 'zip', options = {}, strict = false }) {
  if (format === 'zip') { const r = await zipProject(await readOutgoing(), projectId); return { ...r, files: null }; }
  // Started before the build, so an encoder that does not start is said at once.
  if (options.woff2) await startWoff2();
  const { tree, root } = await readOutgoing();
  // The model is read from the same bytes, not from the file system a second time (issue #190).
  const saved = createMemoryFS([...tree]);
  const manifest = JSON.parse(toText(tree.get(join(root, 'stemma.json'))));
  const dsPath = join(root, manifest.sources.designspace);
  const srcDir = dirname(dsPath);
  const name = (root ?? projectId).replace(/\.stemma$/, '');
  const read = async () => {
    const { font, report } = await loadProject(saved);
    return { font, check: () => { if (strict) refuseDamage(format, report.problems, { some: !EXPORT_FORMATS[format]?.variable && !!(options.only || options.masters) }); } };
  };
  if (format === 'ufo') {
    const out = new Map();
    for (const [p, d] of tree) if (p.startsWith(srcDir + '/') && !isOriginals(p)) out.set(join(`${name}-ufo`, p.slice(srcDir.length + 1)), d);
    // Smart placements are drawn out, as glyphsLib does, because no other UFO tool reads Stemma's smart keys.
    const { font, check } = await read();
    let drawnOut = 0;
    for (const m of font.masters) for (const g of Object.values(font.glyphs)) {
      const layer = g.layers[m.id];
      const flat = layer && drawOutSmart(font, layer);
      if (!flat || flat === layer) continue;
      out.set(join(`${name}-ufo`, m.ufo.dir, 'glyphs', m.ufo.contents[g.name]), writeGlif(g, flat, { isDefault: m.id === glyphSourceMaster(g, font.defaultMaster, font.masters.map((x) => x.id)) }));
      drawnOut++;
    }
    if (drawnOut) check(); // those files are written from the font
    const notes = drawnOut ? [`${drawnOut} glyph layer${drawnOut === 1 ? ' has' : 's have'} smart components drawn out into outlines, so fontmake and other UFO tools draw what Stemma shows.`] : [];
    return { bytes: await zipTree(out, { instead: LINK }), fileName: `${name}-ufo.zip`, files: out.size, notes, brought: importNotes(tree, root) };
  }
  if (format === 'glyphs' || format === 'glyphspackage') {
    const { font, check } = await read();
    check();
    const { text, doc, notes } = writeGlyphs(font, tree, srcDir, { omitSkipped: !!options.omitSkipped, label: `export ${format}` });
    if (format === 'glyphs') return { bytes: new TextEncoder().encode(text), fileName: `${name}.glyphs`, files: null, notes, brought: importNotes(tree, root) };
    const out = new Map([...writePackage(doc)].map(([p, t]) => [join(`${name}.glyphspackage`, p), t]));
    return { bytes: await zipTree(out), fileName: `${name}.glyphspackage.zip`, files: out.size, notes, brought: importNotes(tree, root) };
  }
  if (format === 'otf' || format === 'ttf') {
    const { font, check } = await read();
    check();
    const r = await compileFonts(font, { format, tree, srcDir, only: options.only ?? null, masters: !!options.masters, keepOverlaps: !!options.keepOverlaps, omitSkipped: !!options.omitSkipped, autohint: !!options.autohint, whole: strict });
    if (!r.fonts.length) throw new Error(`export: no font was built. ${r.failed.map((f) => `${f.font}: ${f.reason}`).join(' ')}`);
    return handOver(r.fonts, { format, woff2: !!options.woff2, name: fontSetName(font, name), failed: r.failed, notes: r.notes });
  }
  if (EXPORT_FORMATS[format]?.variable) {
    const { font, check } = await read();
    check();
    try { return await buildVariable(font, { format, options, tree, srcDir, name }); } catch (err) {
      // The build words a refusal for `export variable`; this one may have been asked for as another format.
      if (err instanceof Error) err.message = err.message.replace(/^export variable(?=[: ])/, `export ${format}`);
      throw err;
    }
  }
  throw new Error(`export: unknown format ${format}. Formats: ${Object.keys(EXPORT_FORMATS).join(', ')}`);
}

/**
 * The variable font, or each one that the designspace describes, with TrueType or CFF2 outlines as the format says.
 * @param {Font} font @param {{ format: string, options: { only?: string, omitSkipped?: boolean, woff2?: boolean }, tree: Map<string, Uint8Array | string>, srcDir: string, name: string }} req
 */
async function buildVariable(font, { format, options, tree, srcDir, name }) {
  const { flavor } = EXPORT_FORMATS[format], woff2 = !!options.woff2;
  const plan = variableFontPlan(font, { flavor });
  if (!plan.single) {
    // The designspace describes its variable fonts (<variable-fonts>, or one per discrete value): each is built (issue #236).
    const r = await compileVariableFonts(font, { tree, srcDir, omitSkipped: !!options.omitSkipped, only: options.only ?? null, plan, flavor });
    if (!r.fonts.length) throw new Error(`export ${format}: no font was built. ${r.failed.map((f) => `${f.font}: ${f.reason}`).join(' ')}`);
    const built = r.fonts.map((f) => {
      const m = font.masters.find((x) => x.id === f.defaultMaster);
      return { ...f, target: f.derived ? { kind: 'derived', id: `derived:${f.defaultMaster}`, styleName: f.styleName } : { kind: 'master', id: f.defaultMaster, styleName: m?.name ?? f.styleName } };
    });
    return handOver(built, { format, woff2, name: fontSetName(font, name), failed: r.failed, notes: r.notes });
  }
  const def = defaultMasterOf(font);
  // The variable italic, when the default master has a derived italic recipe (issue #85). It never
  // takes the upright down with it: a failure is a note, as a static font that is not built.
  let it = null, failed = [];
  try { it = await compileVariable(font, { tree, srcDir, omitSkipped: !!options.omitSkipped, italic: true, flavor }); }
  catch (err) { failed = [{ font: 'the variable italic', reason: err.message }]; }
  // Built after the italic, so its STAT links to an italic only when one was built.
  const r = await compileVariable(font, { tree, srcDir, omitSkipped: !!options.omitSkipped, linkItalic: !!it, flavor });
  // The upright last, so "the last build" (a bare sample compare) is the upright.
  const built = [
    ...(it ? [{ ...it.font, target: { kind: 'derived', id: `derived:${def.id}`, styleName: it.font.styleName } }] : []),
    { ...r.font, target: { kind: 'master', id: def.id, styleName: def.name } },
  ];
  const notes = [...r.notes, ...(it ? it.notes.filter((n) => !r.notes.includes(n)).map((n) => `${it.font.fileName}: ${n}`) : [])];
  return handOver(built, { format, woff2, name: fontSetName(font, name), failed, notes });
}

/**
 * A sample text in the saved source against the exact bytes of a built font
 * (src/export/proof.js). targetId is the master, instance or derived italic the build came
 * from; the default master when it is not given. A .woff2 is unpacked first, since the reader does not take one.
 * @param {Outgoing} outgoing
 * @param {{ text: string, bytes: Uint8Array, targetId?: string | null, active?: number | null }} req
 */
export async function compareSavedSample({ tree, root }, { text, bytes, targetId = null, active = null }) {
  // The model is read from the same bytes, not from the file system a second time (issue #190).
  const saved = createMemoryFS([...tree]);
  const manifest = JSON.parse(toText(tree.get(join(root, 'stemma.json'))));
  const srcDir = dirname(join(root, manifest.sources.designspace));
  const { font } = await loadProject(saved);
  const { targets: own } = exportTargets(font);
  const targets = [...own, ...derivedTargets(font, own).targets];
  const wanted = targetId ?? defaultMasterOf(font).id;
  let target = targets.find((t) => t.id === wanted) ?? targets.find((t) => t.id === ownIdAmong(font.masters.map((m) => m.id))(wanted)); // a receipt keeps the id of its day
  let note = null;
  // A build of a derived italic whose recipe was cleared or turned off since: its upright is the nearest source.
  const upright = !target && targetId?.startsWith('derived:') ? targets.find((t) => t.id === targetId.slice(8)) : null;
  if (upright) {
    target = upright;
    note = `This is a build of ${upright.styleName}'s derived italic, whose recipe is cleared or off now; the source side is ${upright.styleName} upright, without the recipe's swaps.`;
  }
  if (!target) throw new Error(`compare: no master or instance with the id ${targetId}. Fonts: ${targets.map((t) => `${t.styleName} (${t.id})`).join(', ')}`);
  const r = await compareSample({ font, tree, srcDir, target, text, bytes: isWoff2(bytes) ? await unpackWoff2(bytes) : bytes, active });
  return note ? { ...r, targetNote: note } : r;
}
