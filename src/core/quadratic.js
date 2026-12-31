// Quadratic curves are read and kept, not edited (docs/design/bezier-editor-spec.md, 11 and 31 December 2026). A run is one of
// them as UFO writes it: a start node, one or more handles with a node implied between each two, and an end node with the
// mark (ufoType "qcurve"). Two handles without the mark are a cubic; one handle is quadratic either way. The registry asks
// here, after each layer operation, whether every run of the layer is still there, and liveLayer (src/treatments/index.js) after
// each treatment. Exports isRun, firstRun, quadraticSide, brokenRun, runName and
// dropBareMarks.

import { segIdFor, segmentsOf } from './model.js';

/** @import { Layer, Path, Point, Segment } from './types.js' */

/** One run: its points in order (start and end left out for a path of handles only), and whether that is all of the path. @typedef {{ path: Path, points: Point[], end: Point | null }} Run */
/** What an operation may do with a run: move its points, take it away, or take it when its whole path goes. Without a word it stays as it is. @typedef {'moves' | 'replaces' | 'withPath'} QuadraticRule */

const isMarked = (/** @type {Point} */ p) => p.ufoType === 'qcurve';

/** Whether a segment is a quadratic curve. @param {Path} path @param {Segment} seg */
export const isRun = (path, seg) => seg.handles.length === 1 || (seg.handles.length > 0 && isMarked(path.points[seg.end]));

/** Why a treatment is not put at a corner or an ending: one of its sides is a quadratic curve. @param {string} id @param {Path} path @param {Segment[]} sides @returns {string | null} */
export const quadraticSide = (id, path, sides) => (sides.some((seg) => isRun(path, seg)) ? `${id} has a quadratic side, which Stemma keeps as it is and does not edit` : null);

/** Whether a path may hold a run, without its segments: a drag asks this of every path on each move. @param {Path} path */
function mayHoldRun({ points: P }) {
  for (let i = 0; i < P.length; i++) {
    if (isMarked(P[i])) return true;
    if (P[i].kind === 'handle' && P[i ? i - 1 : P.length - 1].kind === 'node' && P[(i + 1) % P.length].kind === 'node') return true;
  }
  return P.length > 0 && P.every((p) => p.kind === 'handle');
}

/** @param {Pick<Layer, 'paths'>} layer @returns {Run[]} */
function runsOf(layer) {
  /** @type {Run[]} */
  const out = [];
  for (const path of layer.paths) {
    if (!mayHoldRun(path)) continue;
    const P = path.points;
    if (P.every((p) => p.kind === 'handle')) { out.push({ path, points: P, end: null }); continue; }
    for (const seg of segmentsOf(path)) if (isRun(path, seg)) out.push({ path, points: [P[seg.start], ...seg.handles.map((i) => P[i]), P[seg.end]], end: P[seg.end] });
  }
  return out;
}

/** The first quadratic curve of these paths, or null. @param {Pick<Layer, 'paths'>} layer @returns {Run | null} */
export const firstRun = (layer) => runsOf(layer)[0] ?? null;

/** The lesser of a list and the list backwards, as one text, so a run that was turned round is the same. @param {string[]} list */
const eitherWay = (list) => { const a = list.join(' '), b = [...list].reverse().join(' '); return a < b ? a : b; };

/** What a run is known by: its places, or the ids of its points. A path of handles only is the same from any start. @param {Run} run @param {boolean} byId */
function keyOf({ points, end }, byId) {
  const each = points.map((p) => (byId ? p.id : `${p.x},${p.y}`));
  if (end) return eitherWay(each);
  return `o ${each.map((_, i) => eitherWay([...each.slice(i), ...each.slice(0, i)])).sort()[0]}`;
}

/**
 * The first run of a layer that an operation did not keep, or null. Each one of the draft answers for one of the layer.
 * @param {Layer} before @param {Layer} draft @param {QuadraticRule} [rule]
 * @returns {Run | null}
 */
export function brokenRun(before, draft, rule) {
  if (rule === 'replaces') return null;
  const runs = runsOf(before);
  if (!runs.length) return null;
  const byId = rule === 'moves';
  /** @type {Map<string, number>} */
  const there = new Map();
  for (const r of runsOf(draft)) { const k = keyOf(r, byId); there.set(k, (there.get(k) ?? 0) + 1); }
  /** @type {Set<string> | null} */
  let left = null;
  for (const r of runs) {
    const k = keyOf(r, byId), n = there.get(k) ?? 0;
    if (n) { there.set(k, n - 1); continue; }
    if (rule === 'withPath') {
      left ??= new Set(draft.paths.flatMap((p) => p.points.map((q) => q.id)));
      if (!r.path.points.some((p) => left?.has(p.id))) continue;
    }
    return r;
  }
  return null;
}

/** What to call a run: its segment, or its path when it has no node. @param {Run} run */
export const runName = ({ path, end }) => (end ? segIdFor(end.id) : path.id);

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
  const had = new Set(runsOf(before).map((r) => keyOf(r, false)));
  for (const r of runsOf(draft)) if (r.end?.ufoType && bare.has(r.end.id) && !had.has(keyOf(r, false))) delete r.end.ufoType;
}
