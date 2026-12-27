// The session's picture tool: a PNG of a glyph as the font draws it, of a proposal's before, after and
// difference, or of a glyph or a word at a small size with each pixel enlarged (docs/design/agent-tool-api.md,
// "Pictures for an MCP host"). Read-only.
//
//   await session.tools.picture({ glyph: 'n', master: 'Bold', size: 256 })
//   await session.tools.picture({ text: 'nnoo', pixels: 10 })
//     -> { toolContent: { … what the picture shows, as data }, toolImages: [{ media_type: 'image/png', data: base64 }] }
//
// Two doors call it: the `picture` line (src/agent/cli.js), which keeps within the chat's own bound for an image and answers in text,
// and the MCP server's tool of that name (src/doors/pictureTool.js). It is not a model tool. It is not named
// render: the tool and line of that name answer with SVG text (src/agent/readTools.js).

import { glyphNamed, masterById, splitTarget, unitsPerEmOf } from '../core/model.js';
import { cmapOf, textToGlyphs } from '../core/text.js';
import { applyCalt } from '../core/alternates.js';
import { runKerning } from '../core/kerning.js';
import { toBase64, PICTURE_SIZE, PICTURE_LONG_EDGE, SMALL_PIXELS, CHANGE_LEGEND } from '../reference/index.js';
import { pictureInPool } from '../workers/jobs.js';
/** @import { Font, Layer, Master, Path } from '../core/types.js' */

/** The most characters of a word in one picture. */
const MOST_LETTERS = 24;

/**
 * @typedef {object} PictureInput
 * @property {string} [glyph] default: the glyph in view, or with a proposal the first glyph it changes
 * @property {string} [master] a name or an id; default: the master in view
 * @property {number} [size] the height asked for, in pixels
 * @property {string} [proposal] an open proposal, as $p1
 * @property {string} [text] a word to set, in place of a glyph; with pixels
 * @property {number} [pixels] pixels per em of a small picture, in place of size
 */
/** @typedef {{ toolContent: Record<string, unknown>, toolImages: { media_type: string, data: string }[] }} PictureAnswer */

const round = (/** @type {number} */ v, places = 3) => Math.round(v * 10 ** places) / 10 ** places;

/** Refuse a drawing that holds a point no number places. @param {Path[]} paths @param {string} what */
function drawable(paths, what) {
  const bad = paths.find((p) => p.points.some((q) => !Number.isFinite(q.x) || !Number.isFinite(q.y)));
  if (bad) throw new Error(`picture: ${what}: path ${bad.id} has a point whose position is not a finite number. inspect shows its points.`);
}

/**
 * What the tool reads of the session's state and helpers.
 * @typedef {object} Shared
 * @property {{ font: Font, glyph: string, master: string, pool: Parameters<typeof pictureInPool>[0], proposals: Map<string, { id: string, after: Record<string, unknown> }>, exports: Map<string, unknown> }} s
 * @property {(run: () => Promise<Drawing>, what: string) => Promise<Drawing>} whileCurrent
 * @property {(layer: Layer, masterId: string, font: Font) => { layer: { paths: Path[] } }} inkOf
 * @property {{ proposalFonts: (id: string) => { before: Font, after: Font } | null } | null} api null until the session is built
 */
/** @typedef {{ rev: number, png: Uint8Array, content: Record<string, unknown> }} Drawing */

/** @param {Shared} shared the session's state and helpers, built by createSession in session.js */
export function pictureTools(shared) {
  const { s, whileCurrent, inkOf } = shared;

  /** What a layer draws: its paths with its treatments applied and its components drawn from the font given. @param {Layer} layer @param {string} masterId @param {Font} font @returns {Path[]} */
  const inkPaths = (layer, masterId, font) => inkOf(layer, masterId, font).layer.paths;

  /** The master asked for. @param {string} wanted @returns {Master} */
  function masterFor(wanted) {
    const master = masterById(s.font, wanted);
    if (!master) throw new Error(`picture: no master ${wanted}. Masters: ${s.font.masters.map((m) => m.name).join(', ')}.`);
    return master;
  }

  /**
   * One glyph in one master, or a proposal's before, after and difference.
   * @param {{ glyph?: string, master: string, size: number, proposal?: string, longEdge: number }} input
   */
  async function large(input) {
    const { size, longEdge } = input, font = s.font, master = masterFor(input.master);
    let proposal = null;
    /** The fonts to draw from: the session's, or the proposal's before and after. @type {Font[]} */
    let fonts = [font];
    if (input.proposal !== undefined) {
      // A proposal is named with its $, and found without it too.
      const id = [input.proposal, `$${input.proposal}`].find((k) => s.proposals.has(k) || s.exports.has(k));
      proposal = (id && s.proposals.get(id)) || null;
      const sides = proposal && shared.api?.proposalFonts(proposal.id);
      if (!sides) throw new Error(`picture: ${id ? `${id} is an export proposal, which changes no glyph` : `no open proposal ${input.proposal}`}. Open proposals that change glyphs: ${[...s.proposals.keys()].join(', ') || 'none'}.`);
      fonts = [sides.before, sides.after];
    }
    const changed = proposal ? Object.keys(proposal.after) : [];
    const glyph = input.glyph ?? (proposal ? changed[0] : s.glyph);
    const changes = `It changes ${changed.join(', ') || 'no glyph (font data only)'}`;
    if (glyph === undefined) throw new Error(`picture: ${proposal?.id} changes no glyph (font data only), so name the glyph to draw.`);
    if (fonts.every((f) => !glyphNamed(f, glyph))) throw new Error(proposal ? `picture: no glyph ${glyph}, before or after ${proposal.id}. ${changes}.` : `picture: no glyph ${glyph}.`);

    // What the glyph draws in the master, read from one font; null when it has no layer there (or is not in it).
    const sides = fonts.map((f) => {
      const layer = glyphNamed(f, glyph)?.layers?.[master.id];
      return layer ? { paths: inkPaths(layer, master.id, f), width: layer.width ?? 0 } : null;
    });
    if (sides.every((x) => !x)) throw new Error(`picture: ${glyph} has no layer in ${master.name}.`);
    // A glyph the proposal does not name is drawn when what it draws changes: a composite of a changed base.
    if (proposal && !changed.includes(glyph) && JSON.stringify(sides[0]) === JSON.stringify(sides[1])) throw new Error(`picture: ${proposal.id} does not change ${glyph}, nor anything ${glyph} draws in ${master.name}. ${changes}.`);
    for (const [k, x] of sides.entries()) drawable(x?.paths ?? [], `${glyph} cannot be drawn in ${master.name}${proposal ? ` ${k ? 'after' : 'before'} ${proposal.id}` : ''}`);

    const widths = sides.flatMap((x) => (x ? [x.width] : []));
    const m = master.metrics ?? {};
    const { drawn: picture, rev } = await pictureInPool(s.pool, font, { outlines: {
      outlines: sides.map((x) => x?.paths ?? null),
      box: { xMin: Math.min(0, ...widths), xMax: Math.max(0, ...widths), yMin: Math.min(0, m.descender ?? 0), yMax: Math.max(m.ascender ?? 0, m.capHeight ?? 0, m.xHeight ?? 0) },
      size,
      guides: { xs: [0, ...new Set(widths)], ys: [0, m.xHeight, m.capHeight].filter((v) => typeof v === 'number') },
      longEdge,
    } });
    const f = picture.frame;
    const filled = sides.map((x) => (x?.paths ?? []).filter((p) => p.closed).length);
    const notes = [
      ...(filled.every((n) => !n) ? [`${glyph} has no closed path in ${master.name}, so nothing is filled.`] : []),
      ...(proposal && sides.some((x) => !x) ? [`${glyph} ${sides[0] ? 'is deleted by' : 'is made by'} ${proposal.id}, so one panel is empty.`] : []),
      ...(proposal && !changed.includes(glyph) ? [`${proposal.id} does not change ${glyph} itself: it changes a glyph ${glyph} is built from.`] : []),
      ...(picture.fitted ? [`At ${size} pixels tall the picture would be wider than ${longEdge} pixels, so it is scaled down to ${picture.width} × ${picture.height}.`] : []),
    ];
    return { rev, png: picture.png, content: {
      glyph, master: master.name, ...(proposal ? { proposal: proposal.id } : {}),
      image: { width: picture.width, height: picture.height, type: 'image/png' },
      panels: picture.panels,
      // One panel's grid, so a pixel can be read as a font unit and back; every panel has the same one.
      panel: { width: f.width, height: f.height, gap: picture.gap, unitsPerPixel: round(f.unitsPerPixel), left: round(f.left, 1), top: round(f.top, 1) },
      advanceWidth: proposal && widths.length === 2 && widths[0] !== widths[1] ? { before: widths[0], after: widths[1] } : widths[0],
      shows: `black: ink; grey lines: baseline, x-height, cap height, x = 0 and the advance width. Pixel (c, r) of a panel is font unit (left + c × unitsPerPixel, top − r × unitsPerPixel).${proposal ? ` Difference: ${CHANGE_LEGEND}.` : ''}`,
      ...(notes.length ? { note: notes.join(' ') } : {}),
    } };
  }

  /**
   * The glyphs a word is set in, each with its x in font units: through the font's characters, its contextual
   * alternates, the master's advances and its kerning.
   * @param {Font} font @param {Master} master @param {string} text
   */
  function setWord(font, master, text) {
    const runs = textToGlyphs(font, text, cmapOf(font));
    if (!runs.length) throw new Error('picture: the text is empty; give the word to draw, such as nnoo.');
    if (runs.length > MOST_LETTERS) throw new Error(`picture: ${runs.length} characters, and one picture sets at most ${MOST_LETTERS}. Draw a shorter word.`);
    if (runs.some((r) => r.newline)) throw new Error('picture: the text is one line; leave the line break out.');
    const lacks = [...new Set(runs.flatMap((r) => (r.missing ? [r.missing] : r.space ? ['a space'] : [])))];
    if (lacks.length) throw new Error(`picture: the font has no glyph for ${lacks.join(', ')}, so the word cannot be set.`);
    const shaped = applyCalt(font, runs, { master: master.id }).runs, kern = runKerning(master, shaped);
    let x = 0;
    return shaped.map((r, i) => {
      const at = x;
      x += r.advance + (kern[i] ?? 0);
      return { glyph: /** @type {string} */ (r.glyph), x: at, advance: r.advance };
    });
  }

  /**
   * A glyph or a word at a small size, each pixel enlarged.
   * @param {{ glyph?: string, text?: string, master: string, pixels: number, longEdge: number }} input
   */
  async function small({ glyph: named, text, master: wanted, pixels, longEdge }) {
    const font = s.font, master = masterFor(wanted);
    const alone = text === undefined ? named ?? s.glyph : null;
    if (alone !== null && !glyphNamed(font, alone)) throw new Error(`picture: no glyph ${alone}.`);
    const word = alone !== null ? [{ glyph: alone, x: 0, advance: font.glyphs[alone].layers?.[master.id]?.width ?? 0 }] : setWord(font, master, /** @type {string} */ (text));
    /** Each glyph's outline once, however often the word has it. @type {Map<string, Path[]>} */
    const ink = new Map();
    for (const { glyph } of word) {
      if (ink.has(glyph)) continue;
      const layer = font.glyphs[glyph].layers?.[master.id];
      if (!layer) throw new Error(`picture: ${glyph} has no layer in ${master.name}.`);
      const paths = inkPaths(layer, master.id, font);
      drawable(paths, `${glyph} cannot be drawn in ${master.name}`);
      ink.set(glyph, paths);
    }
    const last = word[word.length - 1], width = last.x + last.advance;
    const unitsPerEm = unitsPerEmOf(font);
    const { drawn, rev } = await pictureInPool(s.pool, font, { small: {
      paths: word.flatMap(({ glyph, x }) => /** @type {Path[]} */ (ink.get(glyph)).map((p) => ({ ...p, points: p.points.map((q) => ({ ...q, x: q.x + x })) }))),
      width, unitsPerEm, pixels, longEdge,
    } });
    const { pixel, enlarged } = drawn, column = (/** @type {number} */ x) => round(x / pixel.unitsPerPixel - pixel.left, 2);
    const inked = [...ink.values()].some((paths) => paths.some((p) => p.closed));
    return { rev, png: drawn.png, content: {
      ...(alone !== null ? { glyph: alone } : { text }), master: master.name, pixelsPerEm: pixels,
      image: { width: drawn.width, height: drawn.height, type: 'image/png' },
      drawn: { width: pixel.width, height: pixel.height, enlarged, unitsPerPixel: round(pixel.unitsPerPixel), baseline: pixel.baseline },
      glyphs: word.map(({ glyph, x }) => ({ glyph, x: column(x) })),
      shows: `The size as it is, ${pixel.width} × ${pixel.height} pixels, each drawn as a square of ${enlarged}. A pixel is darker the more of it ink covers. x is where a glyph starts, in small pixels from the left edge; the baseline is ${pixel.baseline} small pixels from the top. Positions are not rounded to pixels, so one letter can look different in two places. This is Stemma's own plain grey rendering, with no hinting, so a screen can show it differently.${text === undefined ? '' : ' The word is set from left to right, with kerning and contextual alternates; marks are not attached to their letters.'}`,
      ...(inked ? {} : { note: `Nothing is filled: ${alone ?? 'the word'} has no closed path in ${master.name}.` }),
    } };
  }

  return {
    /**
     * A PNG of a glyph, a proposal, or a glyph or word at a small size.
     * longEdge: the most pixels along the picture's longer edge, for a reader that takes fewer than PICTURE_LONG_EDGE.
     * @param {PictureInput} [input] @param {{ longEdge?: number }} [options]
     * @returns {Promise<PictureAnswer>}
     */
    async picture(input = {}, { longEdge = PICTURE_LONG_EDGE } = {}) {
      for (const k of /** @type {const} */ (['glyph', 'master', 'proposal'])) if (input[k] !== undefined && (typeof input[k] !== 'string' || !input[k])) throw new Error(`picture: ${k} is a name, as a string.`);
      const { glyph, proposal, text, pixels } = input;
      if (text !== undefined && typeof text !== 'string') throw new Error('picture: text is the word to draw, as a string.');
      if (pixels !== undefined && input.size !== undefined) throw new Error('picture: size is the height of a large picture and pixels is the size of a small one; give one of them.');
      if (text !== undefined && glyph !== undefined) throw new Error(`picture: draw a glyph or a text, not both; drop ${glyph}, or spell it in the text (/${glyph}).`);
      if (text !== undefined && pixels === undefined) throw new Error('picture: a text is drawn at a small size; give its pixels per em, as pixels: 10, or --pixels 10 on the command line.');
      if (proposal !== undefined && pixels !== undefined) throw new Error('picture: a proposal is drawn large, one glyph at a time; leave out pixels.');
      const size = input.size ?? PICTURE_SIZE.default;
      if (!Number.isInteger(size) || size < PICTURE_SIZE.min || size > PICTURE_SIZE.max) throw new Error(`picture: size is the height asked for in pixels, a whole number from ${PICTURE_SIZE.min} to ${PICTURE_SIZE.max}, not ${JSON.stringify(input.size)}.`);
      if (pixels !== undefined && (!Number.isInteger(pixels) || pixels < SMALL_PIXELS.min || pixels > SMALL_PIXELS.max)) throw new Error(`picture: pixels is the size in pixels per em, a whole number from ${SMALL_PIXELS.min} to ${SMALL_PIXELS.max}, not ${JSON.stringify(pixels)}.`);
      // What is in view is read now: a run that starts over because the font changed draws the same thing.
      const master = input.master ?? splitTarget(s.master)[0], inView = proposal === undefined && text === undefined ? glyph ?? s.glyph : glyph;
      const { png, content } = await whileCurrent(() => (pixels === undefined
        ? large({ glyph: inView, master, size, proposal, longEdge })
        : small({ glyph: inView, text, master, pixels, longEdge })), 'picture');
      return { toolContent: content, toolImages: [{ media_type: 'image/png', data: toBase64(png) }] };
    },
  };
}
