// A picture of an outline: closed paths filled by the nonzero rule, anti-aliased, as PNG bytes, for a
// reader with no screen (an MCP host; docs/design/agent-tool-api.md, "Doors"). One outline is one panel,
// black on white. Two are three panels: before, after, and where they differ. Guides (the baseline, the
// advance width's sides) are thin grey lines under the ink. It reuses the scanline fill that compare
// uses (raster.js) on a grid SUPERSAMPLE times finer each way, then averages, and the PNG writer (png.js).
// The picture is as tall as asked unless that makes it too wide: its longer edge is at most PICTURE_LONG_EDGE.
//
//   await renderSmall({ paths, width: 1240, unitsPerEm: 1000, pixels: 10 })
//     -> { png, width, height, pixel: { width, height, unitsPerPixel, left, baseline }, enlarged: 28 }
//
// renderSmall draws letters as they are at a small size: each pixel is grey by how much ink covers it, and
// is then drawn as a square of `enlarged` pixels, so a reader sees what a screen of that size has to show.

import { polygonsOf, fillPolygons } from './raster.js';
import { encodePalettePNG, encodeRGBPNG } from './png.js';
/** @import { Vec } from '../core/types.js' */

/** The picture's height in pixels: the least, the default and the most asked for. The picture is this tall unless that would make it wider than PICTURE_LONG_EDGE. */
export const PICTURE_SIZE = Object.freeze({ min: 32, default: 256, max: 1024 });
/**
 * The most pixels along the whole picture's longer edge, all panels and the gaps between them counted. A
 * picture that would be wider is scaled down to fit, so it comes out less tall than asked. 2,048 px is
 * twice the tallest picture, well inside what the Claude API takes (8,000 px an edge) and what its models
 * read without shrinking it again (2,576 px on the long edge); both from the vision guide cited in
 * src/agent/images.js, checked 12 December 2026.
 */
export const PICTURE_LONG_EDGE = 2048;
/** The most pixels a small picture holds before it is enlarged: a word of 24 letters is some 25,000. Its mask takes 256 bytes for each. */
const MOST_SMALL = 512 * 512;
/** Sub-pixels per pixel each way, so an edge has 17 levels of grey. */
const SUPERSAMPLE = 4;
/** The same for a small size, where each pixel is seen by itself: 257 levels, so a pixel's grey is its share of ink. */
const SMALL_SUPERSAMPLE = 16;
/** Pixels per em of a small picture: the least and the most. */
export const SMALL_PIXELS = Object.freeze({ min: 6, max: 24 });
/**
 * The most a small picture is enlarged: 28 px a pixel, the side of one patch of an image as a model reads it
 * (the vision guide cited in src/agent/images.js), so a larger one costs more and shows no more.
 */
const MOST_ENLARGED = 28;
const PAPER = 255, GUIDE = 208, GAP = 150;
const SHARED = [64, 64, 64], ONLY_BEFORE = [47, 111, 255], ONLY_AFTER = [229, 56, 59];
/** What the third panel's colours mean. */
export const CHANGE_LEGEND = 'dark grey: ink in both; blue: ink only before (removed); red: ink only after (added)';

/**
 * @typedef {{ width: number, height: number, unitsPerPixel: number, left: number, top: number }} PictureFrame
 * One panel's pixel grid over font units: pixel column c covers x from left + c × unitsPerPixel, and row r
 * covers y down from top − r × unitsPerPixel.
 */

/**
 * How much of each pixel of a frame the polygons cover, 0 to 255.
 * @param {Vec[][]} polys in font units @param {PictureFrame} f @param {number} [n] sub-pixels per pixel each way
 */
function coverageOf(polys, f, n = SUPERSAMPLE) {
  const W = f.width * n, k = n / f.unitsPerPixel;
  const mask = fillPolygons(polys.map((poly) => poly.map((p) => ({ x: (p.x - f.left) * k, y: (f.top - p.y) * k }))), W, f.height * n);
  const out = new Uint8Array(f.width * f.height);
  for (let y = 0; y < f.height; y++) {
    for (let x = 0; x < f.width; x++) {
      let sum = 0;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) sum += mask[(y * n + j) * W + x * n + i];
      out[y * f.width + x] = Math.round((sum * 255) / (n * n));
    }
  }
  return out;
}

/**
 * Draw one outline, or two to compare, to a PNG.
 *   outlines: one list of paths, or two (before, after); a null one is drawn empty.
 *   box: the font units always in the picture (the metrics, say); it grows to hold all the ink.
 *   size: the height asked for, in pixels; the picture is that tall unless it would then be wider than
 *   PICTURE_LONG_EDGE, when the whole of it is scaled down to that width (fitted: true).
 *   guides: x and y positions, in font units, drawn as grey lines.
 *   longEdge: the most pixels along the longer edge, when the reader takes less than PICTURE_LONG_EDGE.
 * Returns the PNG, its size, the frame of one panel (the same for each) and the panels' names in order.
 * A coordinate that is not a finite number is refused, since no pixel grid holds it.
 * @param {{ outlines: (Parameters<typeof polygonsOf>[0] | null)[], box: { xMin: number, yMin: number, xMax: number, yMax: number }, size?: number, guides?: { xs?: number[], ys?: number[] }, longEdge?: number }} options
 */
export async function renderOutlines({ outlines, box, size = PICTURE_SIZE.default, guides = {}, longEdge = PICTURE_LONG_EDGE }) {
  if (outlines.length < 1 || outlines.length > 2) throw new Error('renderOutlines: one outline, or two to compare');
  if (!Number.isInteger(size) || size < PICTURE_SIZE.min || size > PICTURE_SIZE.max) throw new Error(`renderOutlines: size is the height in pixels, a whole number from ${PICTURE_SIZE.min} to ${PICTURE_SIZE.max}`);
  for (const [k, v] of Object.entries({ xMin: box.xMin, yMin: box.yMin, xMax: box.xMax, yMax: box.yMax })) if (!Number.isFinite(v)) throw new Error(`renderOutlines: the box's ${k} is ${v}, not a finite number`);
  outlines.forEach((paths, k) => {
    for (const path of paths ?? []) {
      const bad = path.points.find((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y));
      if (bad) throw new Error(`renderOutlines: ${outlines.length > 1 ? `the ${k ? 'after' : 'before'} outline` : 'the outline'} has a point at (${bad.x}, ${bad.y}), which is not a finite position, so it cannot be drawn`);
    }
  });
  const polys = outlines.map((paths) => polygonsOf(paths ?? []));
  let { xMin, yMin, xMax, yMax } = box;
  for (const p of polys.flat(2)) { xMin = Math.min(xMin, p.x); xMax = Math.max(xMax, p.x); yMin = Math.min(yMin, p.y); yMax = Math.max(yMax, p.y); }
  if (!(xMax > xMin)) xMax = xMin + 1;
  if (!(yMax > yMin)) yMax = yMin + 1;
  const margin = 0.04 * (yMax - yMin);
  const wide = xMax - xMin + 2 * margin, tall = yMax - yMin + 2 * margin;
  if (!Number.isFinite(wide) || !Number.isFinite(tall)) throw new Error('renderOutlines: the outline spans more font units than a number holds, so it cannot be drawn');
  const panels = outlines.length === 1 ? ['outline'] : ['before', 'after', 'difference'];
  const gap = panels.length > 1 ? Math.max(2, Math.round(size / 64)) : 0;
  // The most one panel may be wide for the whole picture to fit its long edge; the height is at most size, which is less.
  const room = Math.floor((longEdge - (panels.length - 1) * gap) / panels.length);
  const fitted = wide / (tall / size) > room;
  const unitsPerPixel = fitted ? wide / room : tall / size;
  /** @type {PictureFrame} */
  const frame = { width: Math.min(room, Math.max(1, Math.ceil(wide / unitsPerPixel))), height: Math.min(size, Math.max(1, Math.ceil(tall / unitsPerPixel))), unitsPerPixel, left: xMin - margin, top: yMax + margin };
  const { width: w, height: h } = frame;
  const covers = polys.map((p) => coverageOf(p, frame));
  // Guides, once for every panel: the pixel column or row a font-unit position falls in.
  const guided = new Uint8Array(w * h);
  for (const x of guides.xs ?? []) { const c = Math.floor((x - frame.left) / unitsPerPixel); if (c >= 0 && c < w) for (let r = 0; r < h; r++) guided[r * w + c] = 1; }
  for (const y of guides.ys ?? []) { const r = Math.floor((frame.top - y) / unitsPerPixel); if (r >= 0 && r < h) for (let c = 0; c < w; c++) guided[r * w + c] = 1; }
  const width = panels.length * w + (panels.length - 1) * gap;
  const rgb = new Uint8Array(width * h * 3).fill(GAP);
  panels.forEach((name, k) => {
    const x0 = k * (w + gap);
    for (let q = 0; q < w * h; q++) {
      const o = (Math.floor(q / w) * width + x0 + (q % w)) * 3;
      const paper = guided[q] ? GUIDE : PAPER;
      if (name !== 'difference') {
        const v = Math.round(paper * (1 - covers[name === 'after' ? 1 : 0][q] / 255));
        rgb[o] = rgb[o + 1] = rgb[o + 2] = v;
        continue;
      }
      const a = covers[0][q] / 255, b = covers[1][q] / 255;
      const both = Math.min(a, b), gone = a - both, added = b - both, rest = 1 - both - gone - added;
      for (let c = 0; c < 3; c++) rgb[o + c] = Math.round(paper * rest + SHARED[c] * both + ONLY_BEFORE[c] * gone + ONLY_AFTER[c] * added);
    }
  });
  return { png: await encodeRGBPNG(width, h, rgb), width, height: h, frame, panels, gap, fitted };
}

/**
 * Draw closed paths as they come out at a small size, enlarged so each pixel can be seen. The baseline and x = 0
 * sit on pixel edges; nothing else is moved to the grid, and nothing is hinted.
 *   width: the advance width in font units, which the picture always holds.
 *   pixels: pixels per em. longEdge: the most pixels along the picture's longer edge.
 * pixel is the small picture's own grid: column c covers x from (left + c) × unitsPerPixel, and row r covers y down
 * from (baseline − r) × unitsPerPixel, both counted in small pixels.
 * @param {{ paths: Parameters<typeof polygonsOf>[0], width: number, unitsPerEm: number, pixels: number, longEdge?: number }} options
 */
export async function renderSmall({ paths, width: advance, unitsPerEm, pixels, longEdge = PICTURE_LONG_EDGE }) {
  if (!Number.isInteger(pixels) || pixels < SMALL_PIXELS.min || pixels > SMALL_PIXELS.max) throw new Error(`renderSmall: pixels is the size in pixels per em, a whole number from ${SMALL_PIXELS.min} to ${SMALL_PIXELS.max}`);
  const unitsPerPixel = unitsPerEm / pixels;
  const polys = polygonsOf(paths);
  let xMin = Math.min(0, advance), xMax = Math.max(0, advance), yMin = 0, yMax = unitsPerPixel;
  for (const p of polys.flat()) { xMin = Math.min(xMin, p.x); xMax = Math.max(xMax, p.x); yMin = Math.min(yMin, p.y); yMax = Math.max(yMax, p.y); }
  // One pixel of paper all round, and every side on a pixel edge counted from the origin and the baseline.
  const left = Math.floor(xMin / unitsPerPixel) - 1, right = Math.ceil(xMax / unitsPerPixel) + 1;
  const bottom = Math.floor(yMin / unitsPerPixel) - 1, top = Math.ceil(yMax / unitsPerPixel) + 1;
  const w = right - left, h = top - bottom;
  if (!Number.isFinite(w) || !Number.isFinite(h)) throw new Error('renderSmall: the outline spans more font units than a number holds, so it cannot be drawn');
  const enlarged = Math.min(MOST_ENLARGED, Math.floor(longEdge / Math.max(w, h)));
  if (enlarged < 1) throw new Error(`picture: at ${pixels} pixels per em it is ${w} × ${h} pixels, and a picture holds ${longEdge} along its longer edge. Draw fewer letters, or fewer pixels per em.`);
  if (w * h > MOST_SMALL) throw new Error(`picture: at ${pixels} pixels per em it is ${w} × ${h} pixels, and a small picture holds ${MOST_SMALL} in all. Draw fewer pixels per em, or the glyph large, with size.`);
  const cover = coverageOf(polys, { width: w, height: h, unitsPerPixel, left: left * unitsPerPixel, top: top * unitsPerPixel }, SMALL_SUPERSAMPLE);
  const width = w * enlarged, height = h * enlarged;
  const grey = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y / enlarged) * w;
    for (let x = 0; x < width; x++) grey[y * width + x] = PAPER - cover[row + Math.floor(x / enlarged)];
  }
  const png = await encodePalettePNG(width, height, grey, Array.from({ length: 256 }, (_, v) => /** @type {[number, number, number]} */ ([v, v, v])));
  return { png, width, height, pixel: { width: w, height: h, unitsPerPixel, left, baseline: top }, enlarged };
}
