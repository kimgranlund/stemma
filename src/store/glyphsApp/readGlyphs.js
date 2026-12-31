// A Glyphs 3 .glyphs file -> a designspace and one UFO 3 per master, as a tree
// of files (Map of path -> text). The tree then opens like any UFO folder
// (store.importTree), so ids, the open check and the report are shared.
//
// The mapping follows glyphsLib 6.17 (builder/*.py), checked on 11 December 2026:
//   fontMaster            -> one UFO; axesValues -> its designspace location; master id kept in com.stemma.masterId
//   metrics/metricValues  -> ascender, capHeight, xHeight, descender, and the italic angle with its sign turned (the first entry of each type)
//   glyph                 -> .glif; unicode (decimal in Glyphs 3), category and subCategory (com.stemma.*),
//                            color -> public.markColor and note -> <note> (builder/glyph.py, read 16 December 2026),
//                            tags -> com.stemma.tags (classes.py GSGlyph, read 16 December 2026),
//                            export = 0 -> public.skipExportGlyphs
//   master layer          -> width, paths, components (ref, pos, scale, angle), anchors
//   closed path           -> its last node is the start node, so it moves to the front (builder/paths.py)
//   node (x,y,t[s])       -> l line, c curve, q qcurve, o off-curve; s smooth
//   kernRight / kernLeft  -> public.kern1.<group> / public.kern2.<group> (builder/groups.py)
//   kerningLTR[master]    -> that UFO's kerning.plist; @MMK_L_ -> public.kern1., @MMK_R_ -> public.kern2.
//   classes, featurePrefixes, features -> features.fea (Glyphs' variable syntax converted: variableFeatures.js)
//   default master        -> glyphsLib's get_regular_master (builder/axes.py): "Variable Font Origin"
//                            (a master id), the old "Variation Font Origin" (a master name), the master
//                            named by the style all masters share ("Regular" when none), else the first
//   axes, instances       -> designspace axes (user range and <map>) and instances, as glyphsLib's
//                            to_designspace_axes and to_designspace_instances give them (axes.js, 6.17.2,
//                            read 12 December 2026): Axis Mappings, else Axis Location on every master,
//                            else the active instances' weight and width classes
//   variable font settings -> <variable-fonts> (type = variable instances; axes.js variableFontSettings, #252)
//   bracket layers        -> <glyph>.BRACKET.varAltNN glyphs and designspace <rules> (brackets.js, glyphsLib
//                            6.17.2 builder/bracket_layers.py and its preflight transformations, read 12 December 2026);
//                            the "Feature for Feature Variations" parameter -> processing="last" (rclt) or the
//                            varLib feature tag lib key
// Brace layers become intermediates (a UFO layer and a sparse source each).
// Everything else (colour layers, backgrounds, hints, guides,
// other custom parameters, RTL kerning, user data) is listed in the report as
// not imported. Glyphs 2 files come in through glyphs2.js and
// .glyphspackage folders through package.js, both as Glyphs 3-shaped data.

import { parseOpenStep } from './openstep.js';
import { designspaceAxes, designspaceInstances, variableFontSettings } from './axes.js';
import { preflightBrackets, bracketGlyphs, expandKerning, BRACKET_LAYER_KEY } from './brackets.js';
import { withAxisNumbers, finiteDesignspace, badDesign } from './axisNumbers.js';
import { isGlyphs2, upgradeGlyphs2, numberOr, numberOrText } from './glyphs2.js';
import { classFields, isClass, isKeptClass } from './instanceClasses.js';
import { infoFromParams, paramOfInfo, GLYPHS_DEFAULT_INFO } from './customParams.js';
import { convertVariableFeatures } from './variableFeatures.js';
import { featureLabels } from './featureLabels.js';
import { calledMark, markKind } from '../../export/markNames.js';
import { fitsAxis } from '../../formats/designspace.js';
import { asDict, writePlist, toPlistLines, UnreadNumber } from '../../formats/plist.js';
import { escapeAttr, escapeText, formatNumber } from '../../formats/xml.js';
import { stylemapNames, styleFlags } from '../../core/styleMap.js';
import { LABEL_COLORS, labelOfGlyphsColor, markColorOfRgba } from '../../core/glyphProperties.js';
import { glyphFileName } from '../glif.js';
import { UNREAD_NAME } from '../glyphFiles.js';
import { soundEntries, textOfNumber } from '../unreadable.js';
import { INFO_TYPES } from '../fontInfoTypes.js';
import { placeOfWrong, rightTypes, saidOfWrong } from '../plistTypes.js';
import { inGlyph } from '../fileFaults.js';
import { safeName } from '../../formats/filePaths.js';
import { MASTER_ID_KEY } from '../ufo.js';
import { SMART_LAYER } from '../ufoLayers.js';
import { ownIdAmong } from '../masterIds.js';

/** @import { GlyphsMaster, GlyphsDoc, GlyphsGlyph, GlyphsKerning, GlyphsLayer, GlyphsNumber, GlyphsParam, GlyphsShape } from './types.js' */
/** @typedef {(what: string, k?: number) => void} Skip */
/** A glyph's or layer's lib on its way to the glif, by key. @typedef {Record<string, unknown>} Lib */
/** The last id given in a layer, and the kinds of node the smooth flag cannot say, by id. @typedef {{ k: number, nodeTypes: Record<string, string> }} Ids */
/** Glyph name -> its .glif text. @typedef {Map<string, string>} Glifs */
/** @import { DesignspaceParts } from './axisNumbers.js' */
/** @import { Glyphs2Doc } from './glyphs2.js' */
/** The parts as designspaceText writes them. @typedef {{ axes: DesignspaceParts['axes'], masters: (DesignspaceParts['masters'][number] & { dir: string })[], instances: ReturnType<typeof designspaceInstances>, braceSources: (DesignspaceParts['braceSources'][number] & { dir: string, sourceName: string })[], rules: (DesignspaceParts['rules'][number] & { subs: string[][] })[], last: boolean, tag: string | null }} WrittenParts */

/** @type {Record<string, string>} */
const METRIC_KEYS = { ascender: 'ascender', 'cap height': 'capHeight', 'x-height': 'xHeight', descender: 'descender', 'italic angle': 'italicAngle' };
/** @type {Record<string, string | null>} */
const NODE_TYPES = { l: 'line', c: 'curve', q: 'qcurve', o: null };
/** @type {Record<string, string>} */
const PROPERTY_KEYS = { copyrights: 'copyright', designers: 'openTypeNameDesigner', designer: 'openTypeNameDesigner', manufacturers: 'openTypeNameManufacturer', manufacturer: 'openTypeNameManufacturer', designerURL: 'openTypeNameDesignerURL', manufacturerURL: 'openTypeNameManufacturerURL', licenses: 'openTypeNameLicense', licenseURL: 'openTypeNameLicenseURL', trademarks: 'trademark', descriptions: 'openTypeNameDescription' };
const KNOWN_FONT_KEYS = new Set(['.appVersion', '.formatVersion', '.upgradedFrom', 'kerningRTL', 'kerningVertical', 'axes', 'classes', 'date', 'familyName', 'featurePrefixes', 'features', 'fontMaster', 'glyphs', 'kerningLTR', 'metrics', 'properties', 'unitsPerEm', 'versionMajor', 'versionMinor', 'DisplayStrings', 'customParameters', 'instances']);
const KNOWN_GLYPH_KEYS = new Set(['glyphname', 'unicode', 'category', 'subCategory', 'export', 'kernLeft', 'kernRight', 'layers', 'lastChange', 'color', 'note', 'tags', 'case', 'script', 'production', 'partsSettings']);
/** The glyph's note on its way to the default master's glif: taken out by layerGlif and written as <note>, never as a lib key. */
const NOTE = 'com.stemma.glyphNote';
/** What a person calls a master's metric or a glyph's setting, for a number that cannot be read. @type {Record<string, string>} */
const METRIC_WORDS = { ascender: 'the ascender', capHeight: 'the cap height', xHeight: 'the x-height', descender: 'the descender', unitsPerEm: 'the units per em', italicAngle: 'the italic angle' };
/** @type {Record<string, string>} */
const SETTING_WORDS = { 'com.stemma.glyphAxes': 'its smart component axes', 'com.stemma.glyphLocation': 'its place on the smart component axes', 'com.stemma.componentValues': 'the settings of its smart components', 'com.stemma.bracketLayer': 'the range of its bracket layer' };
const kernWord = (/** @type {string} */ side) => side.replace(/^public\.kern[12]\.(.*)$/, 'the group $1');
const KNOWN_LAYER_KEYS = new Set(['layerId', 'associatedMasterId', 'width', 'shapes', 'anchors', 'name', 'partSelection']);


/** Report a number that cannot be read, or more of one thing. at: where in the Glyphs file, by its own names and ids; was: its text; said: what the line says for it, its text when left out; glyph is a name here. @typedef {(what: string, places: { at: string[], was: string, said?: string, used?: number, glyph?: string, master?: string }[], left?: string, layer?: boolean, inGlyphs?: boolean) => void} Unread left: what was left out, when it is more than the number; layer: whether that is a layer, which Stemma then does not have */

/** A glyph's code points, without those that are none, each told to unread. @param {GlyphsGlyph} g @param {Unread} unread @returns {number[]} */
const codePointsOf = (g, unread) => [g.unicode].flat().flatMap((u, i) => {
  const cp = u instanceof UnreadNumber || String(u).trim() === '' ? NaN : Number(u); // glyphs2.js marks what was no hexadecimal
  if (Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff) return [cp];
  unread(`${g.glyphname}: a code point`, [{ at: ['glyph', String(g.glyphname), 'unicode', String(i + 1)], was: textOfNumber(typeof u === 'object' ? numberOrText(u) : u), glyph: String(g.glyphname) }]);
  return [];
});

/** The entry of a map that was made with one for this key. @template V @param {Map<string, V>} map @param {string} key @returns {V} */
const held = (map, key) => { const v = map.get(key); if (v === undefined) throw new Error(`.glyphs: nothing is held for ${key}`); return v; };

/**
 * Convert .glyphs text (Glyphs 2 or 3). Returns { tree: Map(path -> text), designspace: path,
 * formatVersion: 2 | 3, report: { problems: [...], notImported: { what: count } } }.
 * @param {string} text @param {{ fileName?: string }} [opts]
 */
export function readGlyphs(text, { fileName = 'Font.glyphs' } = {}) {
  return readGlyphsData(parseOpenStep(text), { fileName });
}

/** A .glyphs file's data has a list of masters with one in it at least. @param {unknown} doc @returns {doc is Record<string, unknown> & { fontMaster: unknown[] }} */
const isGlyphsData = (doc) => { const masters = doc && typeof doc === 'object' && 'fontMaster' in doc ? doc.fontMaster : null; return Array.isArray(masters) && masters.length > 0; };

/**
 * The same, from parsed data (a .glyphs file, or a .glyphspackage put together by package.js).
 * @param {unknown} doc @param {{ fileName?: string, asUser?: Set<string> }} [opts] asUser: for its own second reading, the tags of the axes that the first one gave a range no font can hold
 */
export function readGlyphsData(doc, { fileName = 'Font.glyphs', asUser = new Set() } = {}) {
  if (!isGlyphsData(doc)) throw new Error(`${fileName} is not a .glyphs file.`);
  const formatVersion = isGlyphs2(doc) ? 2 : Number(doc['.formatVersion']);
  if (formatVersion !== 2 && formatVersion !== 3) throw new Error(`${fileName} is in .glyphs file format ${doc['.formatVersion']}; Stemma reads formats 2 and 3.`);
  const given = /** @type {GlyphsDoc} */ (/** @type {unknown} */ (formatVersion === 2 ? upgradeGlyphs2(/** @type {Glyphs2Doc} */ (doc)) : doc));
  /** @type {Record<string, number>} */
  const notImported = {};
  /** @type {Skip} */
  const skip = (what, k = 1) => { notImported[what] = (notImported[what] ?? 0) + k; };
  /** Numbers the file has that a font cannot hold, each left out or replaced. @type {import('../openingReport.js').OpeningProblem[]} */
  const unreadable = [];
  /** @type {Unread} */
  const unread = (what, places, left = 'it was left out', layer = false, inGlyphs = layer) => {
    const said = places.map(({ was, said: v = was }) => (v.trim() === '' ? 'empty' : v)).join(' and '), [{ used }] = places;
    const problem = `${what} was ${said}, which ${places.length > 1 ? 'are not numbers' : 'is not a number'} a font can hold, ${used === undefined ? `so ${left}` : `and is now ${used}`}. ${inGlyphs && !layer ? 'Mend it in the app that made the .glyphs file and open the file again' : `Set it again${layer ? ' there' : ''}`}`;
    unreadable.push({ file: fileName, problem, fix: inGlyphs ? 'Mend it in the app that made the .glyphs file and open the file again.' : 'Set it in Stemma, or mend it in the app that made the .glyphs file and open the file again.', altered: true, places: places.map(({ said: _, ...place }) => ({ kind: 'unread', file: fileName, ...place, ...(place.master === undefined ? {} : { master: ownIdAmong(given.fontMaster.map((m) => m.id))(place.master) }) })) });
  };
  /** @template {{ customParameters?: unknown }} T @param {T} obj @param {string} what @returns {T} */
  const listed = (obj, what) => { if (Array.isArray(obj.customParameters ?? [])) return obj; skip(`${what} custom parameters that are no list`); return { ...obj, customParameters: undefined }; };
  /** @type {GlyphsDoc} */
  const src = withAxisNumbers({ ...listed(given, 'font'), fontMaster: given.fontMaster.map((m) => listed(m, 'master')), ...(given.instances ? { instances: given.instances.map((i) => listed(i, 'instance')) } : {}) }, unread, asUser);
  for (const k of Object.keys(src)) if (!KNOWN_FONT_KEYS.has(k)) skip(`font ${k}`);
  if (src.glyphs?.some((g) => String(g.glyphname) === UNREAD_NAME)) {
    src.glyphs = src.glyphs.filter((g) => String(g.glyphname) !== UNREAD_NAME);
    unreadable.push({ file: fileName, problem: `has a glyph called ${UNREAD_NAME}. Stemma cannot hold a glyph of that name, so it was left out. To use it, give it another name in the app that made the .glyphs file, and open the file again`, fix: 'Rename it in the app that made the .glyphs file and open the file again.', altered: true, places: [{ kind: 'left-out', file: fileName, at: ['glyph', UNREAD_NAME] }] });
  }
  const fontInfo = {};
  const fontMapped = infoFromParams(src.customParameters, fontInfo);
  /** Font info without the values of another type than UFO has, such as fsType = 3 for a list, said by the parameter's name. @param {Record<string, unknown>} info @param {string} whose @param {string[]} at @param {string} [master] */
  const typed = (info, whose, at, master) => {
    /** @type {import('../plistTypes.js').WrongType[]} */
    const wrong = [];
    const right = rightTypes(info, (key) => INFO_TYPES.get(key), wrong);
    for (const w of wrong) unreadable.push({ file: fileName, problem: `${whose}: the custom parameter ${saidOfWrong([{ ...w, called: paramOfInfo(w.at[0]) }]).text}, so it was left out. Mend it in the app that made the .glyphs file and open the file again`, fix: 'Mend it in the app that made the .glyphs file and open the file again.', altered: true, places: [{ ...placeOfWrong(fileName, w, at), ...(master ? { master } : {}) }] });
    return right;
  };
  const familyInfo = typed(fontInfo, 'the font', ['font']);
  for (const p of src.customParameters ?? []) if (!fontMapped.has(p.name) && !['Variable Font Origin', 'Axis Mappings', 'Feature for Feature Variations'].includes(p.name)) skip(`font custom parameter ${p.name}`);
  if (src.kerningRTL) skip('right-to-left kerning');
  if (src.kerningVertical) skip('vertical kerning');

  const family = src.familyName ?? fileName.replace(/\.glyphs$/i, '');
  const base = safeName(family, 'Font');
  const axes = (src.axes ?? []).map((a) => ({ name: a.name, tag: a.tag, hidden: String(a.hidden ?? '0') === '1', implicit: a.implicit }));
  // The first metric of each type, as glyphsLib's GSFontMaster._get_metric takes it (a filter does not count).
  const seenTypes = new Set();
  const metricTypes = (src.metrics ?? []).map((m) => { const k = METRIC_KEYS[m.type]; if (!k || seenTypes.has(k)) return null; seenTypes.add(k); return k; });

  // Font info shared by every master.
  /** @type {Record<string, unknown>} */
  const info = { familyName: family, unitsPerEm: numberOrText(src.unitsPerEm, 1000) };
  if (src.versionMajor !== undefined) info.versionMajor = numberOrText(src.versionMajor);
  if (src.versionMinor !== undefined) info.versionMinor = numberOrText(src.versionMinor);
  if (src.date) { const m = /^(\d{4})-(\d\d)-(\d\d) (\d\d:\d\d:\d\d)/.exec(src.date); if (m) info.openTypeHeadCreated = `${m[1]}/${m[2]}/${m[3]} ${m[4]}`; }
  for (const p of src.properties ?? []) {
    const key = PROPERTY_KEYS[p.key];
    const v = p.value ?? (p.values ?? []).find((x) => x.language === 'dflt' || x.language === 'ENG')?.value ?? p.values?.[0]?.value;
    if (key && v != null) info[key] = v;
    else skip(`font property ${p.key}`);
  }

  // The angle each master has for its italic metric. One upright beside an italic says 0: with nothing said, an export gives it the default master's.
  const angleOf = (/** @type {GlyphsMaster} */ m) => numberOrText((m.metricValues ?? []).find((_, k) => metricTypes[k] === 'italicAngle')?.pos);
  const mixed = src.fontMaster.some((m) => leans(angleOf(m)));
  const masters = src.fontMaster.map((m, i) => {
    /** @type {Record<string, unknown>} */
    const metrics = {};
    (m.metricValues ?? []).forEach((v, k) => { if (metricTypes[k]) metrics[metricTypes[k]] = numberOrText(v.pos); });
    const { italicAngle: lean, ...lines } = metrics, name = m.name ?? `Master ${i + 1}`;
    const location = Object.fromEntries(axes.map((a, k) => [a.name, numberOr(m.axesValues?.[k])]));
    for (const k of Object.keys(m)) if (!['id', 'name', 'axesValues', 'metricValues', 'iconName', 'visible', 'customParameters'].includes(k)) skip(`master ${k}`);
    const masterInfo = { ...GLYPHS_DEFAULT_INFO, ...familyInfo };
    const mapped = infoFromParams(m.customParameters, masterInfo);
    for (const p of m.customParameters ?? []) if (!mapped.has(p.name) && p.name !== 'Axis Location') skip(`master custom parameter ${p.name}`);
    return { id: String(m.id), name, metrics: lines, location, info: { ...slantInfo(family, name, lean ?? (mixed ? 0 : undefined), mixed), ...GLYPHS_DEFAULT_INFO, ...familyInfo, ...typed(masterInfo, name, ['master', String(m.id)], String(m.id)) }, dir: `${base}-${safeName(m.name, `Master${i + 1}`)}.ufo` };
  });
  const taken = new Set();
  for (const m of masters) { while (taken.has(m.dir.toLowerCase())) m.dir = m.dir.replace(/\.ufo$/, '-2.ufo'); taken.add(m.dir.toLowerCase()); }
  const defaultMaster = regularMaster(src.customParameters, masters);
  // User-space axes and instances, as glyphsLib builds them (axes.js).
  const srcMasters = src.fontMaster.map((m) => ({ ...m, id: String(m.id) }));
  const { axes: dsAxes, unmapped } = designspaceAxes(src, axes, srcMasters, /** @type {GlyphsMaster} */ (srcMasters.find((m) => m.id === defaultMaster.id)));
  // An axis with no map has the masters' own values in the font, so those are read again by what a font can hold.
  const tooFar = dsAxes.filter((a) => !asUser.has(a.tag) && !(fitsAxis(a.min) && fitsAxis(a.max)));
  if (tooFar.length) return readGlyphsData(doc, { fileName, asUser: new Set([...asUser, ...tooFar.map((a) => a.tag)]) });
  const dsInstances = designspaceInstances(src, axes, dsAxes, unmapped, family);
  // Variable font settings (Glyphs 3 instances with type = variable) -> <variable-fonts> (#252).
  const varFonts = variableFontSettings(src, dsAxes, family).map((vf) => ({ ...vf, info: soundEntries(typed(vf.info, `the variable font setting ${vf.name}`, ['instance', String(vf.number)]), (key, v, was) => unread(`the variable font setting ${vf.name}: the font info ${key}`, [{ at: ['instance', String(vf.number), key], was, said: v }])) }));
  for (const inst of src.instances ?? []) {
    if (String(inst.exports ?? '1') === '0' || String(inst.active ?? '1') === '0') { skip(inst.type === 'variable' ? 'variable font settings that are off' : 'instances that are off'); continue; }
    const vf = inst.type === 'variable' ? varFonts.find((v) => v.name === String(inst.name ?? 'Regular')) : null;
    for (const f of classFields(inst)) if (inst.type === 'variable') skip(`variable font setting ${f}`); else if (!isClass(inst[f])) skip(`instance ${f} that is no name or number`);
    for (const p of inst.customParameters ?? []) {
      if (vf ? vf.mapped.has(p.name) : ['Axis Location', 'familyName', 'postscriptFontName'].includes(p.name) || isKeptClass(p)) continue;
      skip(`${inst.type === 'variable' ? 'variable font setting' : 'instance'} custom parameter ${p.name}`);
    }
  }

  // Glyphs, kerning groups and the glyph order.
  /** @type {string[]} */
  const order = [];
  /** @type {string[]} */
  const skipExport = [];
  /** @type {Record<string, string[]>} */
  const groups = {};
  /** @type {Map<string, Glifs>} */
  const glifs = new Map(masters.map((m) => [m.id, new Map()]));
  /** @type {Map<string, Glifs[]>} */
  const smartGlifs = new Map(masters.map((m) => [m.id, []])); // master id -> [Map(name -> glif)] by smart layer index
  const masterIds = new Set(masters.map((m) => m.id));
  // Smart parts (partsSettings) whose placements Stemma draws live: src/core/smart.js.
  const parts = new Set((src.glyphs ?? []).filter((g) => g.partsSettings?.length).map((g) => String(g.glyphname)));
  // Bracket layers, after glyphsLib's preflight: reverse brackets resolved, composites given their components' brackets.
  // A layer's place is read only as far as the designspace has axes, and a layer with a bad number there is left out: at a made-up place nothing would show it.
  /** @param {string} name @param {GlyphsLayer} layer @param {string} what @param {{ v: unknown, at: string[] }[]} values @param {string} [left] @returns {boolean} whether the numbers that place the layer can be read; it is said when not */
  const placed = (name, layer, what, values, left = 'the layer was left out with its drawing, which is still in the .glyphs file') => {
    const master = String(layer.associatedMasterId);
    const bad = values.flatMap(({ v, at }) => { const was = badDesign(v); return was === undefined ? [] : [{ at: ['glyph', name, 'layer', String(layer._from ?? layer.layerId), ...at], was, glyph: name, master }]; });
    if (bad.length) unread(`${name}: ${what}${layer.name ? ` ${layer.name}` : ''} in ${masters.find((m) => m.id === master)?.name}`, bad, left, true);
    return !bad.length;
  };
  /** Where a number is in the file: in an attribute, or in the name of a Glyphs 2 layer. @param {string[]} attribute */
  const inLayer = (...attribute) => (formatVersion > 2 ? attribute : ['name', ...attribute.slice(1, 2)]);
  const pre = preflightBrackets(src.glyphs ?? [], masterIds, formatVersion, (g, l, own) => placed(String(g.glyphname), l, `a limit of the ${own ? 'bracket layer' : 'range of the layer'}`,
    (l._rules ?? []).slice(0, dsAxes.length).flatMap((r, k) => ['min', 'max'].map((end, side) => ({ v: r[side], at: inLayer('axisRules', String(k + 1), end) }))),
    own ? undefined : `glyphs that use ${g.glyphname} get no bracket layer from it. The number is still in the .glyphs file`));
  /** @type {{ glyph: string, layer: GlyphsLayer, master: string, exported: boolean }[]} */
  const brackets = [];
  /** @type {Map<string, Map<string, GlyphsLayer>>} */
  const masterLayers = new Map(); // glyph -> master id -> master layer, for implicit bracket layers
  /** @type {Map<string, Lib>} */
  const glyphLibs = new Map();
  /** @type {Map<string, { master: string, name: string, coordinates: (number | UnreadNumber)[], glifs: Glifs }>} */
  const braces = new Map(); // master id + layer name -> { master, name, coordinates, glifs }
  const codePoints = new Map((src.glyphs ?? []).filter((g) => g.unicode !== undefined).map((g) => [String(g.glyphname), codePointsOf(g, unread)]));
  for (const g of pre.glyphs) {
    const name = String(g.glyphname);
    order.push(name);
    for (const k of Object.keys(g)) if (!KNOWN_GLYPH_KEYS.has(k)) skip(`glyph ${k}`);
    const unicodes = codePoints.get(name) ?? [];
    if (String(g.export) === '0') skipExport.push(name);
    if (g.kernRight) (groups[`public.kern1.${g.kernRight}`] ??= []).push(name);
    if (g.kernLeft) (groups[`public.kern2.${g.kernLeft}`] ??= []).push(name);
    /** @type {Lib} */
    const glyphLib = {};
    if (g.category) glyphLib['com.stemma.category'] = g.category;
    if (g.subCategory) glyphLib['com.stemma.subCategory'] = g.subCategory;
    // A colour label (a number) or an RGBA colour -> public.markColor, as glyphsLib's builder/glyph.py; the note -> <note>.
    // A colour that is neither (glyphsLib logs it as invalid) is not brought in.
    const label = labelOfGlyphsColor(g.color), rgba = markColorOfRgba(g.color);
    if (label != null) glyphLib['public.markColor'] = LABEL_COLORS[label];
    else if (rgba) glyphLib['public.markColor'] = rgba;
    else if (g.color !== undefined) skip('glyph color that is neither a label nor an RGBA color');
    if (g.note) glyphLib[NOTE] = String(g.note);
    // Glyphs 3 tags (glyphsLib classes.py GSGlyph) -> com.stemma.tags.
    const tags = [g.tags ?? []].flat().map(String).filter(Boolean);
    if (tags.length) glyphLib['com.stemma.tags'] = tags;
    /** @type {{ name: string, min: number | UnreadNumber, max: number | UnreadNumber }[]} */
    const axes = (g.partsSettings ?? []).map((/** @type {{ name: string, bottomValue?: GlyphsNumber, topValue?: GlyphsNumber }} */ a) => ({ name: String(a.name), min: numberOrText(a.bottomValue), max: numberOrText(a.topValue) }));
    if (axes.length) glyphLib['com.stemma.glyphAxes'] = axes;
    // Glyphs poles (1 = bottom, 2 = top) -> values on the axes.
    const location = (/** @type {Record<string, unknown> | undefined} */ sel) => Object.fromEntries(axes.filter((a) => sel && Object.hasOwn(sel, a.name) && sel[a.name] !== undefined).map((a) => [a.name, String(sel?.[a.name]) === '1' ? a.min : a.max]));
    glyphLibs.set(name, glyphLib);
    const zeroWidth = nonspacingMark(name, g, codePoints);
    const smartCount = new Map();
    for (const layer of g.layers ?? []) {
      const lid = String(layer.layerId);
      const owner = String(layer.associatedMasterId ?? '');
      if (axes.length && layer.partSelection && masterIds.has(owner) && !masterIds.has(lid)) {
        const k = smartCount.get(owner) ?? 0;
        smartCount.set(owner, k + 1);
        const list = held(smartGlifs, owner);
        list[k] ??= new Map();
        list[k].set(name, layerGlif(name, unicodes, layer, { 'com.stemma.glyphLocation': asDict(location(layer.partSelection)), 'com.stemma.smartLayerId': `s${k + 1}` }, skip, parts, unread, owner));
        continue;
      }
      if (layer._rules && masterIds.has(owner) && !masterIds.has(lid) && !String(layer.name ?? '').includes('.background')) {
        brackets.push({ glyph: name, layer, master: owner, exported: String(g.export) !== '0' });
        continue;
      }
      const brace = masterIds.has(owner) && !masterIds.has(lid) && braceOf(layer, formatVersion);
      if (brace) {
        if (!placed(name, layer, 'a coordinate of the brace layer', brace.coordinates.flatMap((v, k) => (dsAxes.some((a) => a.name === src.axes?.[k]?.name) ? [{ v, at: inLayer('coordinates', String(k + 1)) }] : [])))) continue;
        // A brace layer: one UFO layer per name in its master's UFO, and one sparse source each (glyphsLib to_ufo_layer, _to_designspace_source_layer).
        const key = `${owner}\u0000${brace.name}`;
        if (!braces.has(key)) braces.set(key, { master: owner, name: brace.name, coordinates: brace.coordinates, glifs: new Map() });
        /** @type {Lib} */
        const lib = {};
        held(braces, key).glifs.set(name, layerGlif(name, unicodes, zeroWidth ? markLayer(layer, lib) : layer, lib, skip, parts, unread, owner));
        continue;
      }
      if (layer.associatedMasterId || !masterIds.has(lid)) { skip('other layers (alternates, color layers)'); continue; }
      if (!masterLayers.has(name)) masterLayers.set(name, new Map());
      held(masterLayers, name).set(lid, layer);
      for (const k of Object.keys(layer)) if (!KNOWN_LAYER_KEYS.has(k) && !k.startsWith('_')) skip(`layer ${k}`); // _rules: added by preflightBrackets
      /** @type {Lib} */
      const lib = lid === defaultMaster.id ? { ...glyphLib } : {};
      if (axes.length && layer.partSelection) lib['com.stemma.glyphLocation'] = asDict(location(layer.partSelection));
      held(glifs, lid).set(name, layerGlif(name, unicodes, zeroWidth ? markLayer(layer, lib) : layer, lib, skip, parts, unread, lid));
    }
  }

  // Bracket glyphs: written to each master, kerned as their parent, swapped in by the rules.
  const kerns = new Map(masters.map((m) => [m.id, convertKerning(src.kerningLTR?.[m.id], m, unread)]));
  /** @type {string[]} */
  const extraNames = [];
  const { glyphs: bracketed, rules } = brackets.length ? bracketGlyphs(brackets, dsAxes, masters.map((m) => m.id), masterLayers) : { glyphs: [], rules: [] };
  let nonExportBracket = false;
  for (const b of bracketed) {
    if (!extraNames.includes(b.name)) extraNames.push(b.name);
    /** @type {Lib} */
    const lib = b.master === defaultMaster.id ? { ...glyphLibs.get(b.parent) } : {};
    // Where the glyph came from, so a .glyphs export writes it back as a bracket layer (writeGlyphs.js).
    lib[BRACKET_LAYER_KEY] = { glyph: b.parent, ...(b.implicit || b.layer._synthesized ? { implicit: true } : { name: String(b.layer.name ?? ''), axisRules: (b.layer._rules ?? []).map((/** @type {(GlyphsNumber | null)[]} */ [lo, hi]) => ({ ...(lo != null ? { min: lo } : {}), ...(hi != null ? { max: hi } : {}) })) }) };
    held(glifs, b.master).set(b.name, layerGlif(b.name, [], b.layer, lib, skip, parts, unread, b.master));
    if (skipExport.includes(b.parent)) { if (!skipExport.includes(b.name)) skipExport.push(b.name); nonExportBracket = true; }
    expandKerning(b.parent, b.name, groups, kerns.get(b.master) ?? null);
  }
  if (nonExportBracket) skipExport.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const featureTag = (src.customParameters ?? []).find((p) => p.name === 'Feature for Feature Variations' && String(p.disabled) !== '1')?.value;
  const dsRules = { rules, last: featureTag === 'rclt', tag: featureTag && featureTag !== 'rclt' && featureTag !== 'rvrn' ? String(featureTag) : null };

  // features.fea: classes, prefixes, then features, as glyphsLib writes them.
  const fea = [];
  // A class keeps its code's line breaks, so a # comment in it ends at its line (glyphsLib builder/features.py).
  for (const c of src.classes ?? []) {
    if (c.automatic === '1') skip('automatic classes (kept as their last generated code)');
    fea.push(commentIf(c.disabled, `@${String(c.name).replace(/^@/, '')} = [ ${String(c.code ?? '')}\n];`));
  }
  for (const p of src.featurePrefixes ?? []) {
    if (p.automatic === '1') skip('automatic prefixes (kept as their last generated code)');
    fea.push(`# Prefix: ${p.name ?? ''}\n${commentIf(p.disabled, p.code ?? '')}`);
  }
  for (const f of src.features ?? []) {
    const tag = f.tag ?? f.name;
    if (f.automatic === '1') skip('automatic features (kept as their last generated code)');
    fea.push(commentIf(f.disabled, `feature ${tag} {\n${featureLabels(f, String(tag), skip)}${f.automatic === '1' ? '# automatic\n' : ''}${f.code ?? ''}\n} ${tag};`));
  }
  // Glyphs' variable syntax (condition, #ifdef VARIABLE, (wght:900) values) in feaLib's, as glyphsLib writes it.
  // Code the converter refuses stays as written, and the report says why: the export names the line.
  const problems = [...pre.warnings];
  let feaText = fea.length ? fea.join('\n\n') + '\n' : '';
  if (feaText) {
    try {
      const converted = convertVariableFeatures(feaText, dsAxes);
      feaText = converted.fea;
      problems.push(...converted.warnings);
    } catch (e) {
      problems.push(`features: ${/** @type {Error} */ (e).message}; the feature code is kept as written`);
    }
  }

  // Write the tree.
  /** @type {Map<string, string>} */
  const tree = new Map();
  const dsPath = `${base}.designspace`;
  // Brace sources after their master, sorted by location, at the brace's coordinates filled up from the master's (glyphsLib).
  const braceSources = [...braces.values()].map((b) => {
    const m = masters.find((x) => x.id === b.master) ?? defaultMaster; // always one of them
    const location = Object.fromEntries(axes.map((a, k) => [a.name, k < b.coordinates.length ? /** @type {number} */ (b.coordinates[k]) : m.location[a.name]])); // one that is none left its layer out, but for an axis the designspace has not, whose place is not written
    return { ...b, dir: m.dir, sourceName: `${family} ${m.name} ${b.name}`, location, folder: `glyphs.${glyphFileName(b.name, new Set()).replace(/\.glif$/, '')}` };
  });
  tree.set(dsPath, designspaceText({ axes: dsAxes, masters, instances: dsInstances, braceSources, ...dsRules }, variableFontsXML(varFonts), unread));
  for (const m of masters) {
    const ufo = m.dir;
    tree.set(`${ufo}/metainfo.plist`, writePlist({ creator: 'app.stemma', formatVersion: 3 }));
    // An upright whose angle cannot be read beside an italic gets 0, as a blank one does. No command sets an angle, so it is mended in Glyphs.
    const upright = mixed && !m.info.styleMapStyleName;
    const sound = soundEntries({ ...info, ...m.info, styleName: m.name, ...m.metrics }, (key, v, was) => {
      const angle = key === 'italicAngle';
      unread(`${m.name}: ${METRIC_WORDS[key] ?? `the font info ${key}`}`, [{ at: ['master', m.id, key], was, said: v, master: m.id, ...(angle && upright ? { used: 0 } : {}) }], undefined, false, angle);
    });
    tree.set(`${ufo}/fontinfo.plist`, writePlist(upright ? { ...sound, italicAngle: 0 } : sound));
    /** @type {Lib} */
    const lib = { 'public.glyphOrder': order, [MASTER_ID_KEY]: m.id };
    if (skipExport.length) lib['public.skipExportGlyphs'] = skipExport;
    tree.set(`${ufo}/lib.plist`, writePlist(lib));
    const smart = held(smartGlifs, m.id);
    const braceLayers = braceSources.filter((b) => b.master === m.id);
    tree.set(`${ufo}/layercontents.plist`, writePlist([['public.default', 'glyphs'], ...smart.map((_, i) => [`${SMART_LAYER}${i + 1}`, `glyphs.${SMART_LAYER}${i + 1}`]), ...braceLayers.map((b) => [b.name, b.folder])]));
    for (const b of braceLayers) {
      /** @type {Record<string, string>} */
      const c = {};
      const used = new Set();
      for (const name of order) {
        const glif = b.glifs.get(name);
        if (glif === undefined) continue;
        c[name] = glyphFileName(name, used);
        tree.set(`${ufo}/${b.folder}/${c[name]}`, glif);
      }
      tree.set(`${ufo}/${b.folder}/contents.plist`, writePlist(c));
    }
    smart.forEach((glyphsAt, i) => {
      const folder = `${ufo}/glyphs.${SMART_LAYER}${i + 1}`;
      /** @type {Record<string, string>} */
      const c = {};
      const used = new Set();
      for (const name of order) {
        const glif = glyphsAt.get(name);
        if (glif === undefined) continue;
        c[name] = glyphFileName(name, used);
        tree.set(`${folder}/${c[name]}`, glif);
      }
      tree.set(`${folder}/contents.plist`, writePlist(c));
    });
    if (Object.keys(groups).length) tree.set(`${ufo}/groups.plist`, writePlist(groups));
    const kern = kerns.get(m.id);
    if (kern) tree.set(`${ufo}/kerning.plist`, writePlist(kern));
    if (feaText) tree.set(`${ufo}/features.fea`, feaText);
    /** @type {Record<string, string>} */
    const contents = {};
    const usedFiles = new Set();
    for (const name of [...order, ...extraNames]) {
      const glif = held(glifs, m.id).get(name);
      if (glif == null) continue;
      contents[name] = glyphFileName(name, usedFiles);
      tree.set(`${ufo}/glyphs/${contents[name]}`, glif);
    }
    tree.set(`${ufo}/glyphs/contents.plist`, writePlist(contents));
  }
  return { tree, designspace: dsPath, formatVersion, report: { problems, notImported, unreadable } };
}

/**
 * A brace (intermediate) layer's UFO layer name and design coordinates, or null (glyphsLib 6.17.2 classes.py
 * _is_brace_layer, _brace_coordinates, _brace_layer_name, read 13 December 2026): Glyphs 3 marks one with
 * attr.coordinates and names it from them, `{660}` or `{660, 100}`; Glyphs 2 writes them in the layer name,
 * which is kept whole.
 * @param {GlyphsLayer} layer
 * @param {number} formatVersion
 * @returns {{ name: string, coordinates: (number | UnreadNumber)[] } | null} coordinates: numbers, and an UnreadNumber for one that is none
 */
function braceOf(layer, formatVersion) {
  if (formatVersion > 2) {
    const c = layer.attr?.coordinates;
    if (c == null) return null;
    const list = [c].flat();
    return { name: `{${list.map((v) => String(v)).join(', ')}}`, coordinates: list.map((v) => numberOrText(v)) };
  }
  const name = String(layer.name ?? '');
  if (!name.includes('{') || !name.includes('}') || name.includes('.background')) return null;
  return { name, coordinates: name.slice(name.indexOf('{') + 1, name.indexOf('}')).split(',').map((v) => numberOrText(v.trim())) };
}

/**
 * glyphsLib's get_regular_master (builder/axes.py), on { id, name } masters.
 * @template {{ id: string, name: string }} M @param {GlyphsParam[] | undefined} params @param {M[]} masters @returns {M}
 */
export function regularMaster(params, masters) {
  const p = (/** @type {string} */ name) => (params ?? []).find((x) => x.name === name);
  const origin = p('Variable Font Origin');
  if (origin) { const m = origin.value ? masters.find((x) => x.id === String(origin.value)) : null; if (m) return m; }
  else if (p('Variation Font Origin')) { const v = p('Variation Font Origin')?.value; const m = v ? masters.find((x) => x.name === String(v)) : null; if (m) return m; }
  let base = (masters[0].name ?? '').split(' ').filter(Boolean);
  for (const m of masters) { const style = (m.name ?? '').split(' '); base = style.filter((s) => base.includes(s)); }
  const baseStyle = base.join(' ') || 'Regular';
  return masters.find((m) => m.name === baseStyle)
    ?? masters.find((m) => m.name.split(' ').filter((s) => s !== 'Regular').join(' ') === baseStyle)
    ?? masters[0];
}

const commentIf = (/** @type {unknown} */ disabled, /** @type {string} */ code) => (String(disabled) === '1' ? code.split('\n').map((l) => `# ${l}`).join('\n') : code);

/** @param {GlyphsKerning | undefined} k @param {{ id: string, name: string }} master @param {Unread} unread */
function convertKerning(k, master, unread) {
  if (!k) return null;
  const side = (/** @type {string} */ key, /** @type {boolean} */ first) => String(key).replace(first ? /^@MMK_L_/ : /^@MMK_R_/, first ? 'public.kern1.' : 'public.kern2.');
  // Object.fromEntries keeps a side called __proto__ (#1277).
  return Object.fromEntries(Object.entries(k).map(([a, row]) => {
    /** @type {Record<string, number | UnreadNumber>} */
    const r = Object.fromEntries(Object.entries(row).map(([b, v]) => [side(b, false), numberOrText(v)]));
    // soundEntries takes out each number that could not be read.
    return [side(a, true), /** @type {Record<string, number>} */ (soundEntries(r, (b, v, was) => unread(`${master.name}: the kerning of ${kernWord(side(a, true))} and ${kernWord(b)}`, [{ at: ['kerning', master.id, side(a, true), b], was, said: v, master: master.id }])))];
  }));
}

/**
 * The designspace file.
 * @param {WrittenParts} parts
 * @param {string | null} variableFonts its <variable-fonts> @param {Unread} unread told each number the readers missed, which finiteDesignspace replaces or leaves out
 */
export function designspaceText(parts, variableFonts, unread) {
  const { axes, masters, instances, braceSources, rules, last, tag } = finiteDesignspace(parts, unread);
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<designspace format="5.0">'];
  const n = formatNumber;
  if (axes.length) {
    lines.push('  <axes>');
    for (const a of axes) {
      const head = `    <axis tag="${escapeAttr(a.tag)}" name="${escapeAttr(a.name)}" minimum="${n(a.min)}" maximum="${n(a.max)}" default="${n(a.default)}"${a.hidden ? ' hidden="1"' : ''}`;
      if (!a.map) { lines.push(`${head}/>`); continue; }
      lines.push(`${head}>`, ...a.map.map(([u, d]) => `      <map input="${n(u)}" output="${n(d)}"/>`), '    </axis>');
    }
    lines.push('  </axes>');
  }
  if (rules.length) {
    lines.push(last ? '  <rules processing="last">' : '  <rules>');
    for (const r of rules) {
      lines.push(`    <rule name="${escapeAttr(r.name)}">`, '      <conditionset>');
      for (const [axisName, [lo, hi]] of Object.entries(r.box)) lines.push(`        <condition name="${escapeAttr(axisName)}" minimum="${n(lo)}" maximum="${n(hi)}"/>`);
      lines.push('      </conditionset>', ...r.subs.map(([a, b]) => `      <sub name="${escapeAttr(a)}" with="${escapeAttr(b)}"/>`), '    </rule>');
    }
    lines.push('  </rules>');
  }
  const loc = (/** @type {Record<string, number>} */ location) => ['      <location>', ...axes.map((a) => `        <dimension name="${escapeAttr(a.name)}" xvalue="${n(location[a.name])}"/>`), '      </location>'];
  lines.push('  <sources>');
  for (const m of masters) {
    lines.push(`    <source filename="${escapeAttr(m.dir)}" stylename="${escapeAttr(m.name)}">`, ...loc(m.location), '    </source>');
    const sortKey = (/** @type {{ location: Record<string, number> }} */ b) => axes.map((a) => b.location[a.name]);
    const mine = braceSources.filter((b) => b.master === m.id).sort((a, b) => { const ka = sortKey(a), kb = sortKey(b); for (let k = 0; k < ka.length; k++) if (ka[k] !== kb[k]) return ka[k] - kb[k]; return 0; });
    for (const b of mine) lines.push(`    <source filename="${escapeAttr(b.dir)}" name="${escapeAttr(b.sourceName)}" layer="${escapeAttr(b.name)}">`, ...loc(b.location), '    </source>');
  }
  lines.push('  </sources>');
  if (variableFonts) lines.push(variableFonts);
  if (instances.length) {
    lines.push('  <instances>');
    for (const i of instances) {
      const attrs = [['familyname', i.familyName], ['stylename', i.styleName], ['postscriptfontname', i.postscriptFontName], ['stylemapfamilyname', i.styleMapFamilyName], ['stylemapstylename', i.styleMapStyleName]]
        .filter(([, v]) => v != null).map(([k, v]) => ` ${k}="${escapeAttr(v)}"`).join('');
      lines.push(`    <instance name="${escapeAttr(`${i.familyName} ${i.styleName}`)}"${attrs}>`, ...loc(i.location), ...(i.lib ? libLines(i.lib) : []), '    </instance>');
    }
    lines.push('  </instances>');
  }
  if (tag) lines.push('  <lib>', '    <dict>', '      <key>com.github.fonttools.varLib.featureVarsFeatureTag</key>', `      <string>${escapeAttr(tag)}</string>`, '    </dict>', '  </lib>');
  lines.push('</designspace>', '');
  return lines.join('\n');
}

/** The <lib> of an <instance> or a <variable-font>. @param {Record<string, unknown>} lib */
const libLines = (lib) => ['      <lib>', ...toPlistLines(lib, 4).map((/** @type {string} */ l) => (l.startsWith('\t') ? l.replace(/^\t+/, (/** @type {string} */ t) => '  '.repeat(t.length)) : l)), '      </lib>'];

/** The variable font settings as a designspace <variable-fonts> element (designspaceLib's layout), or null when there are none. @param {{ name: string, filename: string, axes: string[], info: Record<string, unknown> }[]} settings */
function variableFontsXML(settings) {
  if (!settings.length) return null;
  const lines = ['  <variable-fonts>'];
  for (const vf of settings) {
    lines.push(`    <variable-font name="${escapeAttr(vf.name)}" filename="${escapeAttr(vf.filename)}">`, '      <axis-subsets>', ...vf.axes.map((a) => `        <axis-subset name="${escapeAttr(a)}"/>`), '      </axis-subsets>');
    if (Object.keys(vf.info).length) lines.push(...libLines({ 'public.fontInfo': vf.info }));
    lines.push('    </variable-font>');
  }
  lines.push('  </variable-fonts>');
  return lines.join('\n');
}

/** Where glyphsLib keeps a nonspacing mark's width from Glyphs when it writes the mark with none (builder/glyph.py ORIGINAL_WIDTH_KEY). */
export const ORIGINAL_WIDTH_KEY = 'com.schriftgestaltung.Glyphs.originalWidth';

/**
 * What an italic master's font info says of its slant (#1228), as glyphsLib 6.17.2 writes it (builder/masters.py, names.py, read
 * 28 December 2026): the angle with its sign turned, since a lean to the right is above 0 in Glyphs and below 0 in a UFO, and the
 * names that link it to its upright: Light Italic is the Italic of "Family Light". A master is italic by its angle or by its name.
 * An angle that cannot be read is passed on to be named, and makes no italic: it is left out, or 0 for an upright beside an italic (#1237). An upright gets no names, and its angle
 * of 0 only in a file where another master leans, so the files of an upright family are what they were.
 * @param {string} family @param {string} name @param {unknown} lean the angle in Glyphs, text when it cannot be read
 * @param {boolean} mixed whether some master of the file leans @returns {Record<string, unknown>}
 */
function slantInfo(family, name, lean, mixed) {
  const angle = typeof lean === 'number' ? 0 - lean : lean, { bold, italic } = styleFlags(name, leans(lean));
  return {
    ...(angle != null && (angle !== 0 || mixed) ? { italicAngle: angle } : {}),
    ...(italic ? stylemapNames(family, name, bold, true, undefined) : {}),
  };
}

/** Whether an italic angle is a number that leans. @param {unknown} lean */
const leans = (lean) => typeof lean === 'number' && Number.isFinite(lean) && lean !== 0;

/**
 * Whether Glyphs exports a glyph as a nonspacing mark, with no advance width (glyphsLib 6.17.2 builder/glyph.py,
 * read 13 December 2026: category "Mark" and subcategory "Nonspacing", from the glyph or from Glyphs' glyph data).
 * src/export/markNames.js knows what that data calls a mark, by name; any other glyph is read from Unicode: a nonspacing
 * mark (Mn) by its own code point, else by the code point of the glyph its name starts with (acutecomb.case reads
 * acutecomb, brevecomb-cy reads brevecomb), and a ligature of marks (dieresiscomb_acutecomb) when every part is one.
 * A name that neither knows (dot-xx) keeps its width.
 * @param {string} name
 * @param {GlyphsGlyph} g
 * @param {Map<string, number[]>} codePoints glyph name -> its code points, for the whole font
 */
function nonspacingMark(name, g, codePoints) {
  if (g.category != null && String(g.category) !== 'Mark') return false;
  const kind = markKind(name), own = codePoints.get(name);
  if (g.subCategory != null) {
    // A subcategory alone makes no mark of a letter: glyphsLib takes the category from the data then, by the name, or by the character for a name the data lacks.
    return String(g.subCategory) === 'Nonspacing' && (g.category != null || calledMark(name, (n) => codePoints.get(n)));
  }
  if (kind) return kind === 'nonspacing';
  const isMn = (/** @type {number} */ cp) => /\p{Mn}/u.test(String.fromCodePoint(cp));
  if (own?.length) return own.every(isMn);
  // A part is looked up as written, then without a script suffix (brevecomb-cy reads brevecomb).
  const mn = (/** @type {string} */ p) => [p, p.replace(/-[a-z]+$/, '')].some((q) => { const cps = codePoints.get(q); return !!cps?.length && cps.every(isMn); });
  return name.split('.')[0].split('_').every(mn);
}

/** A nonspacing mark's layer as glyphsLib writes it: no width, its width from Glyphs kept in the glyph lib. @param {GlyphsLayer} layer @param {Lib} lib @returns {GlyphsLayer} */
function markLayer(layer, lib) {
  const width = numberOr(layer.width, 0);
  if (!(width > 0 && Number.isFinite(width))) return layer; // one that cannot be read is written as it is, for readGlif to report
  lib[ORIGINAL_WIDTH_KEY] = width;
  return { ...layer, width: 0 };
}

/**
 * One layer as .glif text, with Stemma's ids (p1, n2 ... c7) in shape order, so a part's master and smart layers match.
 * @param {string} name @param {number[]} unicodes @param {GlyphsLayer} layer @param {Lib} withNote its lib, with the note still in it
 * @param {Skip} skip @param {Set<string>} parts the glyphs that are smart parts @param {Unread} unread @param {string} master
 */
function layerGlif(name, unicodes, layer, withNote, skip, parts, unread, master) {
  const { [NOTE]: note, ...glyphLibRest } = withNote;
  let glyphLib = glyphLibRest;
  const out = ['<?xml version="1.0" encoding="UTF-8"?>', `<glyph name="${escapeAttr(name)}" format="2">`, `\t<advance width="${formatNumber(numberOr(layer.width, 600))}"/>`];
  for (const u of unicodes) out.push(`\t<unicode hex="${u.toString(16).toUpperCase().padStart(4, '0')}"/>`);
  if (note) out.push(`\t<note>${escapeText(String(note))}</note>`);
  for (const a of layer.anchors ?? []) {
    const [x, y] = (a.pos ?? [0, 0]).map((v) => numberOr(v));
    out.push(`\t<anchor x="${formatNumber(x)}" y="${formatNumber(y)}" name="${escapeAttr(a.name)}"/>`);
  }
  /** @type {string[]} */
  const outline = [];
  /** @type {Ids} */
  const ids = { k: 0, nodeTypes: {} };
  /** @type {Record<string, Record<string, number | UnreadNumber>>} */
  const values = {};
  for (const s of layer.shapes ?? []) {
    if (s.ref !== undefined) {
      const id = `c${++ids.k}`;
      if (parts.has(String(s.ref))) { const v = Object.fromEntries(Object.entries(s.piece ?? {}).map(([k, x]) => [k, numberOrText(x)])); if (Object.keys(v).length) values[id] = asDict(v); }
      else if (s.piece || s.smartComponentValues) skip('smart component settings on a glyph that is not a smart part');
      outline.push(component(s, skip, id));
      continue;
    }
    if (!s.nodes) { skip('shapes that are neither paths nor components'); continue; }
    outline.push(inGlyph(name, () => contour(s, ids)));
  }
  if (outline.length) out.push('\t<outline>', ...outline, '\t</outline>');
  if (Object.keys(ids.nodeTypes).length) glyphLib = { ...glyphLib, 'com.stemma.nodeTypes': ids.nodeTypes };
  if (Object.keys(values).length) glyphLib = { ...glyphLib, 'com.stemma.componentValues': values };
  glyphLib = soundEntries(glyphLib, (key, v, was) => unread(`${name}: ${SETTING_WORDS[key] ?? 'one of its settings'}`, [{ at: ['glyph', name, 'layer', String(layer.layerId), key], was, said: v, glyph: name, master }]));
  if (Object.keys(glyphLib).length) out.push('\t<lib>', ...toPlistLines(glyphLib, 2), '\t</lib>');
  out.push('</glyph>', '');
  return out.join('\n');
}

/**
 * One path as a <contour>. Points get Stemma's ids here (p1, n2, h3 ... in
 * point order, as the UFO reader would give them), so node types the smooth
 * flag cannot say go in com.stemma.nodeTypes: a smooth node with a line on
 * one side is a tangent node (Bezier spec, node types), and a node whose
 * user data says g2 is super-smooth (written by writeGlyphs.js).
 * @param {GlyphsShape} path @param {Ids} ids
 */
function contour(path, ids) {
  const closed = String(path.closed) === '1';
  let nodes = (path.nodes ?? []).map((node) => {
    const [x, y, t, data] = node;
    const type = String(t ?? 'l');
    const kind = type[0];
    if (!(kind in NODE_TYPES)) throw new Error(`.glyphs: unknown node type ${type}`);
    return { x: numberOr(x), y: numberOr(y), type: NODE_TYPES[kind], smooth: type.length > 1 && type[1] === 's', g2: data?.['com.stemma.nodeType'] === 'g2' };
  });
  if (closed && nodes.length) nodes = [nodes[nodes.length - 1], ...nodes.slice(0, -1)];
  else if (nodes.length) nodes[0] = { ...nodes[0], type: 'move' };
  const cid = `p${++ids.k}`;
  const len = nodes.length;
  const pts = nodes.map((p, i) => {
    const id = `${p.type ? 'n' : 'h'}${++ids.k}`;
    if (p.type && p.smooth) {
      // The segment into this node is a line when it is a line node; the one out is a line when the next node is.
      const next = nodes[(i + 1) % len];
      const inLine = p.type === 'line' || p.type === 'move';
      const outLine = (closed || i + 1 < len) && next.type === 'line';
      if (p.g2) ids.nodeTypes[id] = 'g2';
      else if (inLine !== outLine && (closed || (i > 0 && i < len - 1))) ids.nodeTypes[id] = 'tangent';
    }
    return `\t\t\t<point x="${formatNumber(p.x)}" y="${formatNumber(p.y)}"${p.type ? ` type="${p.type}"` : ''}${p.smooth && p.type ? ' smooth="yes"' : ''} identifier="${id}"/>`;
  });
  return [`\t\t<contour identifier="${cid}">`, ...pts, '\t\t</contour>'].join('\n');
}

/** @param {GlyphsShape} c @param {Skip} skip @param {string} id */
function component(c, skip, id) {
  /** @type {Record<string, number>} */
  let m;
  if (c.transform) {
    // Glyphs 2: the full matrix (m11, m12, m21, m22, tX, tY), as UFO's xScale, xyScale, yxScale, yScale, xOffset, yOffset.
    const [xx = 1, xy = 0, yx = 0, yy = 1, dx = 0, dy = 0] = c.transform.map((v) => numberOr(v));
    m = { xScale: xx, xyScale: xy, yxScale: yx, yScale: yy, xOffset: dx, yOffset: dy };
  } else {
    const [dx, dy] = (c.pos ?? [0, 0]).map((v) => numberOr(v));
    const [sx, sy] = (c.scale ?? [1, 1]).map((v) => numberOr(v, 1));
    const a = (numberOr(c.angle) * Math.PI) / 180;
    const cos = Math.cos(a), sin = Math.sin(a);
    if (c.slant) skip('slanted components (imported without the slant)');
    m = { xScale: sx * cos, xyScale: sx * sin, yxScale: -sy * sin, yScale: sy * cos, xOffset: dx, yOffset: dy };
  }
  const attrs = Object.entries(m).filter(([k, v]) => (k === 'xScale' || k === 'yScale' ? !(Math.abs(v - 1) <= 1e-9) : !(Math.abs(v) <= 1e-9))).map(([k, v]) => ` ${k}="${formatNumber(Math.round(v * 1e6) / 1e6)}"`).join('');
  return `\t\t<component base="${escapeAttr(String(c.ref))}"${attrs} identifier="${id}"/>`;
}
