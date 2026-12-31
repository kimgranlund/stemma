// Font outlines from Stemma layers: components resolved, quadratic source
// curves read as TrueType splines, overlaps removed, directions set, and the
// result rounded for CFF (cubic, counter-clockwise outer) or TrueType
// (quadratic through cu2qu, clockwise outer).
//
//   glyphOutline(layers, name, { flavor: 'cff' | 'ttf', keepOverlaps, exported, maxErr })
//     -> { cubic: [[{ type: 'line'|'cubic', pts }]] }            CFF: rounded contours
//     -> { contours: [[{ x, y, on }]] } | { components: [...] }   TrueType
//     plus bounds, openPaths (dropped) and decomposed (bool)
//
// The layers are plain (treatments already drawn in, see sources.js), keyed by
// glyph name, all with masterId 'export', so componentPaths can find bases.

import { segmentsAsCubics, segmentsOf, componentPaths, pathRoles, pathArea } from '../core/model.js';
import { cubicBBox, lerp } from '../core/geometry.js';
import { pathOps } from '../pathops/index.js';
import { cubicToQuadratic } from './cu2qu.js';
import { otRound, otRoundPoint } from './tables.js';

/**
 * A path whose segments are all lines or cubics. A quadratic curve becomes the
 * exact cubics segmentsAsCubics (src/core/model.js) gives every reader.
 */
function cubicPath(path, idPrefix = '') {
  const pts = path.points, segs = segmentsAsCubics(path);
  if (!segs.length) return null;
  let k = 0;
  const id = () => `${idPrefix}e${++k}`;
  /** @type {{ id: string, kind: 'node' | 'handle', x: number, y: number }[]} */
  const out = [];
  const put = (/** @type {'node' | 'handle'} */ kind, /** @type {{ x: number, y: number }} */ { x, y }) => out.push({ id: id(), kind, x, y });
  put('node', segs[0].cubics[0][0]);
  for (const s of segs) for (const [i, [, a, b, to]] of s.cubics.entries()) {
    const hs = s.seg?.handles ?? [];
    // Three or more handles without the mark are not valid in a UFO: the first two are taken, as always.
    if (s.seg?.type === 'quadratic' && hs.length > 2) { put('handle', pts[hs[0]]); put('handle', pts[hs[1]]); }
    else if (s.seg?.type !== 'line') { put('handle', a); put('handle', b); }
    if (path.closed && s === segs[segs.length - 1] && i === s.cubics.length - 1) break; // the closing segment ends at the first node
    put('node', to);
  }
  return { id: path.id, closed: path.closed, points: out, ...(path.perMaster ? { perMaster: path.perMaster } : {}) };
}

export const reversed = (path) => ({ ...path, points: path.closed ? [path.points[0], ...path.points.slice(1).reverse()] : [...path.points].reverse() });

/** Closed paths of a glyph with components decomposed (mirrored ones turned back), all cubic. */
export function flatPaths(layer, font) {
  const own = layer.paths.map((p) => cubicPath(p, `${p.id}:`)).filter(Boolean);
  const comps = componentPaths(layer, font).map((p) => {
    const c = cubicPath(p, `${p.id}:`);
    return c && p.mirrored ? reversed(c) : c;
  }).filter(Boolean);
  const all = [...own, ...comps];
  return { closed: all.filter((p) => p.closed), open: all.filter((p) => !p.closed).length };
}

/** Which paths to reverse so outer contours run counter-clockwise and counters clockwise, by nesting depth. */
export function directionFlips(paths) {
  const roles = pathRoles({ paths });
  return paths.map((p, i) => {
    const a = pathArea(p);
    if (a === 0) return false;
    const wantCCW = roles[i] !== 'counter';
    return (a > 0) !== wantCCW;
  });
}

/** Outer contours counter-clockwise, counters clockwise, by nesting depth. */
function setDirections(paths) {
  const flips = directionFlips(paths);
  return paths.map((p, i) => (flips[i] ? reversed(p) : p));
}

/** Segments of a cubic-only closed path as [{ type, pts }] (pts include the start point). */
export function segmentList(path) {
  const P = path.points;
  return segmentsOf(path).map((s) => ({ type: s.handles.length ? 'cubic' : 'line', pts: [P[s.start], ...s.handles.map((i) => P[i]), P[s.end]] }));
}

/**
 * A component's 2×2 as the glyf table stores it (F2Dot14, 1/16384), so bounds and maxp are
 * figured from the numbers the font holds, as fontTools does when it reads them back (a 0.85
 * scale is stored as 0.8499755859375, and can move a rounded point by one unit).
 */
export const asF2Dot14 = (v) => Math.round(v * 16384) / 16384;

/** Rounds away float noise of the extrema maths (an extremum of 63.99999999 on a curve between integer points is 64). */
const clean = (v) => Math.round(v * 1e6) / 1e6;

export function boundsOfCubic(contours) {
  let b = null;
  for (const c of contours) for (const s of c) {
    const bb = s.type === 'cubic' ? cubicBBox(s.pts) : { xMin: Math.min(s.pts[0].x, s.pts[1].x), xMax: Math.max(s.pts[0].x, s.pts[1].x), yMin: Math.min(s.pts[0].y, s.pts[1].y), yMax: Math.max(s.pts[0].y, s.pts[1].y) };
    b = b ? { xMin: Math.min(b.xMin, bb.xMin), yMin: Math.min(b.yMin, bb.yMin), xMax: Math.max(b.xMax, bb.xMax), yMax: Math.max(b.yMax, bb.yMax) } : bb;
  }
  return b && { xMin: Math.floor(clean(b.xMin)), yMin: Math.floor(clean(b.yMin)), xMax: Math.ceil(clean(b.xMax)), yMax: Math.ceil(clean(b.yMax)) };
}

function boundsOfPoints(contours) {
  let b = null;
  for (const c of contours) for (const p of c) b = b ? { xMin: Math.min(b.xMin, p.x), yMin: Math.min(b.yMin, p.y), xMax: Math.max(b.xMax, p.x), yMax: Math.max(b.yMax, p.y) } : { xMin: p.x, yMin: p.y, xMax: p.x, yMax: p.y };
  return b;
}

/**
 * The error of a glyph that places itself through what it places, with the whole way round (#1090).
 * @param {string} name @param {string[]} path the glyphs from the first one looked at to the one that places it
 */
export const componentLoop = (name, path) => new Error(`${name} places itself through its components (${[...path.slice(path.indexOf(name)), name].join(' → ')}), so it has no outline. Remove one of these placements.`);

/** A TrueType composite is kept when it has no outline of its own and every component can be one. */
export function compositeOK(layer, font, exported) {
  if (layer.paths.length || !layer.components?.length) return false;
  return layer.components.every((c) => {
    const [a, b, cc, d] = c.transform;
    return exported.has(c.base) && font.glyphs[c.base]?.layers.export && a * d - b * cc > 0
      && [a, b, cc, d].every((v) => v >= -2 && v < 2) && Math.abs(c.transform[4]) < 32768 && Math.abs(c.transform[5]) < 32768;
  });
}

/**
 * The outline of one glyph for one flavour. `font` is { glyphs: { [name]: { layers: { export: layer } } } }.
 */
export function glyphOutline(font, name, { flavor, keepOverlaps = false, exported = new Set(), maxErr = 1 }) {
  const layer = font.glyphs[name].layers.export;
  if (flavor === 'ttf' && compositeOK(layer, font, exported)) {
    return { components: layer.components.map((c) => ({ base: c.base, transform: [...c.transform.slice(0, 4).map(asF2Dot14), otRound(c.transform[4]), otRound(c.transform[5])] })), openPaths: 0, decomposed: false };
  }
  const { closed, open } = flatPaths(layer, font);
  let paths = closed;
  if (paths.length && !keepOverlaps) paths = pathOps.union(paths).paths.filter((p) => p.closed);
  paths = setDirections(paths);
  const decomposed = !!layer.components?.length;

  if (flavor === 'cff') {
    const cubic = paths.map((p) => segmentList(p).map((s) => ({ type: s.type, pts: s.pts.map(otRoundPoint) })));
    return { cubic, bounds: boundsOfCubic(cubic), openPaths: open, decomposed };
  }
  // TrueType: quadratics from the unrounded cubics, then round, then reverse to clockwise-outer.
  const contours = paths.map((p) => {
    const segs = segmentList(p);
    const out = [];
    for (const s of segs) {
      if (s.type === 'line') { out.push({ ...otRoundPoint(s.pts[1]), on: true }); continue; }
      const q = cubicToQuadratic(s.pts.map((pt) => [pt.x, pt.y]), maxErr);
      for (let i = 1; i < q.length; i++) out.push({ x: otRound(q[i][0]), y: otRound(q[i][1]), on: i === q.length - 1 });
    }
    // out ends at the start node; put it first, then reverse keeping the start.
    out.unshift(out.pop());
    return [out[0], ...out.slice(1).reverse()];
  }).filter((c) => c.length);
  return { contours, bounds: boundsOfPoints(contours), openPaths: open, decomposed };
}
