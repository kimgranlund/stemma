// Quadratic curves are read and kept, not edited (docs/design/bezier-editor-spec.md, 11 and 31 December 2026). One is, as
// UFO writes it, a start node, one or more handles with a node implied between each two, and an end node with the
// mark (ufoType "qcurve"). Two handles without the mark are a cubic; one handle is quadratic either way. The registry asks
// here, after each layer operation, whether every such curve of the layer is still there, and liveLayer (src/treatments/index.js) after
// each treatment. Exports isQuadratic, firstQuadratic, quadraticSide, settleQuadratics, lostQuadratic, quadraticName and
// dropBareMarks.

import { segIdFor, segmentsOf } from './model.js';

/** @import { Layer, OneCubic, Path, Point, Segment, Spline } from './types.js' */

/** One curve: its points in order, and the node it ends at; null for a path of handles only, which is all of the curve. @typedef {{ path: Path, points: Point[], end: Point | null }} QuadraticCurve */
/** What an operation may do with a curve: move the points it names, take it away, or take it when its whole path goes. Without a word it stays as it is. @typedef {'moves' | 'replaces' | 'withPath'} QuadraticRule */

const isMarked = (/** @type {Point} */ p) => p.ufoType === 'qcurve';

/** Whether a segment is a quadratic curve, as segmentsOf typed it: a spline, or a curve of one handle. @param {Segment} seg @returns {seg is Spline | (OneCubic & { handles: [number] })} */
export const isQuadratic = (seg) => seg.type === 'spline' || seg.handles.length === 1;

/** Why a treatment is not put at a corner or an ending: one of its sides is a quadratic curve. @param {string} id @param {Segment[]} sides @returns {string | null} */
export const quadraticSide = (id, sides) => (sides.some(isQuadratic) ? `${id} has a quadratic side, which Stemma keeps as it is and does not edit` : null);

/** Whether a path may hold a quadratic curve, without its segments: a drag asks this of every path on each move. @param {Path} path */
function mayHoldQuadratic({ points: P }) {
  for (let i = 0; i < P.length; i++) {
    if (isMarked(P[i])) return true;
    if (P[i].kind === 'handle' && P[i ? i - 1 : P.length - 1].kind === 'node' && P[(i + 1) % P.length].kind === 'node') return true;
  }
  return P.length > 0 && P.every((p) => p.kind === 'handle');
}

/** @param {Pick<Layer, 'paths'>} layer @returns {QuadraticCurve[]} */
function quadraticsOf(layer) {
  /** @type {QuadraticCurve[]} */
  const out = [];
  for (const path of layer.paths) {
    if (!mayHoldQuadratic(path)) continue;
    const P = path.points;
    if (P.every((p) => p.kind === 'handle')) { out.push({ path, points: P, end: null }); continue; }
    for (const seg of segmentsOf(path)) if (isQuadratic(seg)) out.push({ path, points: [P[seg.start], ...seg.handles.map((i) => P[i]), P[seg.end]], end: P[seg.end] });
  }
  return out;
}

/** The first quadratic curve of these paths, or null. @param {Pick<Layer, 'paths'>} layer @returns {QuadraticCurve | null} */
export const firstQuadratic = (layer) => quadraticsOf(layer)[0] ?? null;

/** The lesser of a list and the list backwards, as one text, so a curve that was turned round is the same. @param {string[]} list */
const eitherWay = (list) => { const a = list.join(' '), b = [...list].reverse().join(' '); return a < b ? a : b; };

/** What a curve is known by: its places, or the ids of its points. A path of handles only is the same from any start. @param {QuadraticCurve} curve @param {boolean} byId */
function keyOf({ points, end }, byId) {
  const each = points.map((p) => (byId ? p.id : `${p.x},${p.y}`));
  if (end) return eitherWay(each);
  return `o ${each.map((_, i) => eitherWay([...each.slice(i), ...each.slice(0, i)])).sort()[0]}`;
}

/**
 * Put a curve that a step does not mean to move back where it was, when a smooth or tangent node turned it by less than half a
 * unit: rounding on commit would do the same, and without it the curve would drift.
 * @param {Layer} before @param {Layer} draft changed in place @param {Set<string> | null} named the points a move names, whose curves may move; null: no curve may
 */
export function settleQuadratics(before, draft, named) {
  const curves = quadraticsOf(before).filter((c) => !c.points.some((p) => named?.has(p.id)));
  if (!curves.length) return;
  const now = new Map(draft.paths.flatMap((p) => p.points.map((q) => [q.id, q])));
  const near = (/** @type {Point} */ p) => { const q = now.get(p.id); return !!q && Math.abs(q.x - p.x) < 0.5 && Math.abs(q.y - p.y) < 0.5; };
  for (const c of curves) if (c.points.every(near)) for (const p of c.points) Object.assign(/** @type {Point} */ (now.get(p.id)), { x: p.x, y: p.y });
}

/**
 * The first curve of a layer that an operation did not keep, or null. Each one of the draft answers for one of the layer.
 * @param {Layer} before @param {Layer} draft @param {QuadraticRule} [rule]
 * @param {Set<string> | null} [named] under 'moves', the points the step names: a curve with none of them stays where it is, so a smooth
 *   or tangent node beside them does not turn its handle. null: the step works on every point.
 * @returns {QuadraticCurve | null}
 */
export function lostQuadratic(before, draft, rule, named = null) {
  if (rule === 'replaces') return null;
  const curves = quadraticsOf(before);
  if (!curves.length) return null;
  if (rule === 'moves') {
    const now = new Map(quadraticsOf(draft).map((c) => [keyOf(c, true), c]));
    return curves.find((c) => {
      const same = now.get(keyOf(c, true));
      return !same || (named && !c.points.some((p) => named.has(p.id)) && keyOf(c, false) !== keyOf(same, false));
    }) ?? null;
  }
  // A path that went whole asks for nothing, so its curve does not take the answer of another at the same places.
  const left = rule === 'withPath' ? new Set(draft.paths.flatMap((p) => p.points.map((q) => q.id))) : null;
  /** @type {Map<string, number>} */
  const there = new Map();
  for (const c of quadraticsOf(draft)) { const k = keyOf(c, false); there.set(k, (there.get(k) ?? 0) + 1); }
  for (const c of curves) {
    if (left && !c.path.points.some((p) => left.has(p.id))) continue;
    const k = keyOf(c, false), n = there.get(k) ?? 0;
    if (!n) return c;
    there.set(k, n - 1);
  }
  return null;
}

/** What to call a curve: its segment, or its path when it has no node. @param {QuadraticCurve} curve */
export const quadraticName = ({ path, end }) => (end ? segIdFor(end.id) : path.id);

/**
 * UFO allows a marked node with no handles before it, a straight line. When an operation gives such a line handles, the person
 * asked for a cubic, so the mark goes from the draft. A curve that was there before and ends at such a node now keeps it: it was
 * turned round, or came with it.
 * @param {Layer} before @param {Layer} draft
 */
export function dropBareMarks(before, draft) {
  /** @type {Set<string> | null} */
  let bare = null;
  for (const path of before.paths) {
    if (!path.points.some(isMarked)) continue;
    for (const seg of segmentsOf(path)) if (!seg.handles.length && isMarked(path.points[seg.end])) (bare ??= new Set()).add(path.points[seg.end].id);
  }
  if (!bare) return;
  const had = new Set(quadraticsOf(before).map((r) => keyOf(r, false)));
  for (const r of quadraticsOf(draft)) if (r.end?.ufoType && bare.has(r.end.id) && !had.has(keyOf(r, false))) delete r.end.ufoType;
}
