// The fonts and the acts of test/blendOlder.test.js: each place where an operation blends a glyph between masters (#1218;
// docs/design/masters-and-axes.md, "Drawing a new layer as the font has it"), in fonts where the two ways of blending can differ and in one where they cannot.
import { createHash } from 'node:crypto';
import { createSampleFont } from '../../src/data/sampleFont.js';
import { createSession } from '../../src/agent/session.js';
import { runCommand } from '../../src/agent/cli.js';
import { makeLayer } from '../../src/core/model.js';
/** @import { Font, Layer } from '../../src/core/types.js' */

const HEAVY = /** @type {Record<string, number>} */ ({ 'm-light': 60, 'm-mid': 90, 'm-bold': 160, own: 120, far: 300 });
/** A box, wider in a heavier master, in the masters named. @param {string} name @param {string[]} ids @returns {Record<string, Layer>} */
const boxes = (name, ids) => Object.fromEntries(ids.map((id) => [id, makeLayer(name, id, 400 + HEAVY[id], [{ closed: true, points: [[50, 0], [50 + HEAVY[id], 0], [50 + HEAVY[id], 500], [50, 500]] }])]));
/** @param {string} name @param {string} base @param {string} id @param {number} dx @returns {Layer} */
const placing = (name, base, id, dx) => ({ ...makeLayer(name, id, 500 + dx, []), components: [{ id: 'c1', base, transform: [1, 0, 0, 1, dx, 0] }] });
/** A composite of a base in the masters named, with its own layer at i1 where at names its master. @param {string} name @param {string} base @param {string[]} ids @param {string} [at] @returns {any} */
const composite = (name, base, ids, at) => ({ name, layers: Object.fromEntries(ids.map((id, i) => [id, placing(name, base, id, i * 10)])), ...(at ? { intermediates: { i1: placing(name, base, at, 15) } } : {}) });

/**
 * Light 300 and Bold 700, or with Medium 500 between them. H is drawn from its skeleton. It and box, which some masters may lack, have a
 * layer at i1; bar, which they lack too, has none, and c, a composite of bar, has one. With nested c places pair, which places bar.
 * @param {{ medium?: boolean, lacks?: string[], end?: number, at: number, own: string, barAtEnd?: boolean, nested?: boolean }} o
 */
async function font({ medium = false, lacks = [], end = 700, at, own, barAtEnd = false, nested = false }) {
  const s = createSession({ font: createSampleFont(), glyph: 'n' });
  if (medium) await runCommand(s, 'edit addMaster name=Medium id=m-mid location.wght=500 copy=interpolate');
  await runCommand(s, 'draw H');
  const f = /** @type {any} */ (structuredClone(s.font)), ids = ['m-light', ...(medium ? ['m-mid'] : []), 'm-bold'];
  const drawn = ids.filter((id) => !lacks.includes(id));
  // The kerning and the heights are blended with the masters, so each has its own.
  for (const [i, m] of f.masters.entries()) Object.assign(m, { kerning: { n: { n: -40 * (i + 1) } }, metrics: { ...m.metrics, xHeight: 500 + 20 * i }, zones: { xHeight: 10 + i } });
  f.glyphs = { n: f.glyphs.n, H: f.glyphs.H, box: { name: 'box', layers: boxes('box', drawn) }, bar: { name: 'bar', layers: boxes('bar', drawn) }, pair: composite('pair', 'bar', ids), c: composite('c', nested ? 'pair' : 'bar', ids, own) };
  for (const id of lacks) delete f.glyphs.H.layers[id];
  f.designspace = {
    axes: [{ id: 'axis1', tag: 'wght', name: 'Weight', minimum: 300, default: 300, maximum: end, inner: '' }], instances: [], extra: [], extraSources: [],
    intermediates: [{ id: 'i1', name: `{${at}}`, master: own, location: { wght: at } }, ...(barAtEnd ? [{ id: 'i2', name: `{${end}}`, master: 'm-bold', location: { wght: end } }] : [])],
  };
  f.glyphs.H.intermediates = { i1: { ...structuredClone(f.glyphs.H.layers[own] ?? f.glyphs.H.layers['m-light']), masterId: own } };
  const layer = (/** @type {string} */ name, /** @type {string} */ like, /** @type {string} */ master) => ({ ...boxes(name, [like])[like], masterId: master });
  f.glyphs.box.intermediates = { i1: layer('box', 'own', own) };
  if (barAtEnd) f.glyphs.bar.intermediates = { i2: layer('bar', 'far', 'm-bold') };
  return /** @type {Font} */ (f);
}

/** @typedef {{ make: () => Promise<Font>, at: number, near: string, extra?: any[] }} Case at: where a layer or a master is added; near: its master; extra: steps that go first in the same act */
/** @type {Record<string, Case>} */
export const FONTS = {
  'a master lacks the glyph': { make: () => font({ medium: true, lacks: ['m-bold'], at: 600, own: 'm-mid' }), at: 650, near: 'm-mid' },
  'the axis runs past the last drawing': { make: () => font({ end: 900, at: 800, own: 'm-bold' }), at: 850, near: 'm-bold' },
  'it does for the masters, and one glyph has a layer at its end': { make: () => font({ end: 900, at: 800, own: 'm-bold', barAtEnd: true }), at: 850, near: 'm-bold' },
  'the act itself makes the axis longer': { make: () => font({ at: 500, own: 'm-light' }), at: 800, near: 'm-bold', extra: [{ op: 'setAxis', args: { axis: 'wght', maximum: 900 } }] },
  'the master of the layer lacks the glyph': { make: () => font({ medium: true, lacks: ['m-mid'], at: 550, own: 'm-mid' }), at: 450, near: 'm-mid' },
  'a composite places a composite': { make: () => font({ end: 900, at: 800, own: 'm-bold', nested: true }), at: 850, near: 'm-bold' },
  'none of this': { make: () => font({ medium: true, at: 600, own: 'm-mid' }), at: 650, near: 'm-mid' },
};

const edit = (/** @type {any[]} */ ...steps) => `edit ${JSON.stringify(steps)} -- Act`;
/** Each act as a line, for a case. @type {Record<string, (c: Case) => string>} */
export const ACTS = {
  'addMaster copy interpolate': (c) => edit(...c.extra ?? [], { op: 'addMaster', args: { name: 'New', id: 'm-new', location: { wght: c.at }, copy: 'interpolate' } }),
  addIntermediate: (c) => edit(...c.extra ?? [], { op: 'addIntermediate', args: { glyph: 'bar', master: c.near, location: { wght: c.at } } }),
  'setIntermediate blend': (c) => edit(...c.extra ?? [], { op: 'setIntermediate', args: { id: 'i1', ...(c.extra ? { location: { wght: c.at } } : {}), blend: 'box', orMaster: true } }),
  draw: () => 'draw H --replace -- Act',
  'system redraw': () => 'system redraw H --fresh -- Act',
  setSidebearings: (c) => edit({ op: 'setSidebearings', glyph: 'c', master: layerOf(c), allMasters: false, args: { left: 20, right: 30 } }),
  'addComponent useWidth': (c) => edit({ op: 'addComponent', glyph: 'c', master: layerOf(c), allMasters: false, args: { base: 'bar', useWidth: true } }),
  decomposeComponents: (c) => edit({ op: 'decomposeComponents', glyph: 'c', master: layerOf(c), allMasters: false, args: {} }),
  addMissingAnchors: (c) => edit({ op: 'addMissingAnchors', glyph: 'c', master: layerOf(c), allMasters: false, args: {} }),
};
/** The composite's own layer: at i1, whose master the case's font gives. @param {Case} c */
const layerOf = (c) => `${c === FONTS['the act itself makes the axis longer'] ? 'm-light' : c.near}~i1`;

const step = (/** @type {string} */ verb, /** @type {any[]} */ ...steps) => `${verb} ${JSON.stringify(steps)} -- Act`;
const newMaster = { op: 'addMaster', args: { name: 'New', id: 'm-new', location: { wght: 650 }, copy: 'interpolate' } };
/** Bold moves in, so 650 is past the last drawing from then on. */
const inward = step('edit', { op: 'setMaster', args: { master: 'm-bold', location: { wght: 600 } } });
const spaced = (/** @type {string} */ glyph, /** @type {string} */ master) => ({ op: 'setSidebearings', glyph, master, allMasters: false, args: { left: 20, right: 30 } });
/** The font with Bold the default, on an axis that goes on past both ends. @param {Parameters<typeof font>[0]} o @returns {Promise<any>} */
const longer = async (o) => { const f = /** @type {any} */ (await font(o)); Object.assign(f.designspace.axes[0], { minimum: 100, default: 700, maximum: 900 }); f.defaultMaster = 'm-bold'; return f; };
/** Acts one after another; one marked ! is refused. @type {Record<string, { make: () => Promise<Font>, lines: string[] }>} */
export const STORIES = {
  'a proposal accepted after an edit that makes the way matter': { make: () => font({ at: 500, own: 'm-light' }), lines: [step('propose', newMaster), inward, 'accept'] },
  'a proposal accepted in part after such an edit': {
    make: () => font({ at: 650, own: 'm-bold' }),
    lines: [step('propose', spaced('c', 'm-bold~i1'), { op: 'setWidth', glyph: 'n', args: { width: 640 } }), inward, step('edit', { op: 'setWidth', glyph: 'c', master: 'm-bold', allMasters: false, args: { width: 555 } }), 'accept --glyphs c'],
  },
  'a proposal accepted after such an edit, its glyph changed and renamed': {
    make: () => font({ at: 650, own: 'm-bold' }),
    lines: [step('propose', spaced('c', 'm-bold~i1')), inward, step('edit', { op: 'setWidth', glyph: 'c', master: 'm-bold', allMasters: false, args: { width: 555 } }), 'edit renameGlyph glyph=c to=cc -- Name', 'accept'],
  },
  'the masters\' weights differ in their last bit, and a height is rounded': {
    make: async () => { const f = await longer({ medium: true, at: 600, own: 'm-mid' }); f.designspace.intermediates = []; for (const g of ['H', 'box', 'c']) delete f.glyphs[g].intermediates; return f; },
    lines: [step('edit', { op: 'addMaster', args: { name: 'New', id: 'm-new', location: { wght: 450 }, copy: 'interpolate' } })],
  },
  'a base\'s weights differ in their last bit': { make: () => longer({ medium: true, at: 451, own: 'm-light' }), lines: [step('edit', spaced('c', 'm-light~i1'))] },
  'a proposal refused after such an edit, and tried again': {
    make: () => font({ at: 650, own: 'm-bold' }),
    lines: [step('propose', { op: 'createGlyph', args: { glyph: 'x' } }, { op: 'addComponent', glyph: 'c', allMasters: true, args: { base: 'x' } }, spaced('c', 'm-bold~i1')), inward, '!accept --glyphs c', 'accept'],
  },
  'a gesture on a composite\'s own layer': { make: () => font({ end: 900, at: 800, own: 'm-bold' }), lines: ['glyph c', 'master m-bold~i1', `gesture ${JSON.stringify([{ op: 'setSidebearings', args: { left: 20, right: 30 } }])} -- Act`] },
  'a named donor that lacks the glyph, away from the place': {
    make: async () => {
      const f = /** @type {any} */ (await font({ medium: true, lacks: ['m-bold'], at: 600, own: 'm-mid' })), { box } = f.glyphs;
      // What does not blend differs in the two masters, so the new layer shows whose it has.
      box.smartAxes = [{ name: 'Wide', bottom: 0, top: 100 }];
      box.smartLayers = Object.fromEntries(['m-light', 'm-mid'].map((id) => [id, [{ ...boxes('box', [id])[id], id: `s-${id}`, location: { Wide: 100 } }]]));
      for (const id of ['m-light', 'm-mid']) box.layers[id].treatments = [{ id: 't1', type: 'inkTrap', target: { shape: '*' }, params: { depth: id === 'm-light' ? 11 : 22 } }];
      return f;
    },
    lines: [step('edit', { op: 'addMaster', args: { name: 'New', id: 'm-new', location: { wght: 350 }, copy: 'interpolate', from: 'Bold' } })],
  },
  'layers that do not match, past the last drawing': {
    make: async () => { const f = await font({ end: 900, at: 800, own: 'm-bold' }); f.glyphs.box.layers['m-bold'].paths = []; return f; },
    lines: [step('edit', { op: 'setIntermediate', args: { id: 'i1', blend: 'box', orMaster: true } })],
  },
  'a base that has its own layer there and places one that has none': {
    make: async () => { const f = await font({ end: 900, at: 800, own: 'm-bold', nested: true }); f.glyphs.pair.intermediates = { i1: placing('pair', 'bar', 'm-bold', 25) }; return f; },
    lines: [step('edit', spaced('c', 'm-bold~i1'))],
  },
};

/** What a font holds, less what differs from one run to the next: ids made at random and the revision. @param {Font} f */
export function held(f) {
  const random = /^[0-9A-HJKMNP-TV-Z]{26}$/;
  return JSON.parse(JSON.stringify(f, (k, v) => (k === 'rev' || k === 'idEpoch' || (typeof v === 'string' && random.test(v)) ? undefined : v)));
}
/** A short digest of it. @param {Font} f */
export const digestOf = (f) => createHash('sha256').update(JSON.stringify(sorted(held(f)))).digest('hex').slice(0, 12);
/** @param {any} v @returns {any} */
const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);

/** A session that has run a story. @param {{ make: () => Promise<Font>, lines: string[] }} story */
export async function told({ make, lines }) {
  const s = createSession({ font: await make(), glyph: 'n' });
  for (const l of lines) {
    let refused = false;
    try { await runCommand(s, l.replace(/^!/, '')); } catch (err) { if (!l.startsWith('!')) throw err; refused = true; }
    if (l.startsWith('!') && !refused) throw new Error(`${l} was not refused`);
  }
  return s;
}

/** A font after one act, or what refused it. @param {Font} f @param {string} line @returns {Promise<string>} */
export async function after(f, line) {
  const s = createSession({ font: structuredClone(f), glyph: 'n' });
  try { const r = await runCommand(s, line); if (r?.proposal) await runCommand(s, `accept ${r.proposal}`); } catch (err) { return `refused: ${/** @type {Error} */ (err).message.split('\n')[0]}`; }
  return digestOf(s.font);
}
