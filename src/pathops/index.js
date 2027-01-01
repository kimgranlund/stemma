// Path booleans and curve fitting behind one interface.
//
//   pathOps.union(paths)                     overlap removal: { paths, source, changed }
//   pathOps.boolean(subject, clip, op)       op: union | intersection | difference | xor
//   pathOps.fit(points, { tolerance })       points to cubics
//   pathOps.use(backend)                     swap the implementation
//   secondTries()                            how many crossings were looked for a second time so far, in this page or worker
//
// The default backend is pure JS (src/pathops/js). A WebAssembly backend can
// be dropped in with use() as long as it keeps the same contract: plain data
// in and out, nothing mutated, and the source map from every output node back
// to a source node or to the two source segments that cross there. A path's
// per-master mark is carried here, from that map, so a backend need not know it.
// A backend says with each boolean how many crossings it put where Stemma up to 0.5.1 did not
// (second), and declares that it does (countsSecondTries): a saved script rests on it (#1358).
// scripts/bench-ink-outline.mjs times the 200-glyph ink-outline pass so the
// two can be compared on the same work.
//
// Every answer here is a pure function of plain data, so it runs the same in a
// Web Worker as on the main thread. The count of second tries changes no answer.

import { booleanOp } from './js/boolean.js';
import { fitPoints, cubicsToSpec } from './js/fit.js';

export const jsBackend = Object.freeze({
  name: 'js',
  countsSecondTries: true,
  boolean: booleanOp,
  fit: fitPoints,
});

let backend = jsBackend;

let tries = 0;
/**
 * How many crossings were looked for a second time so far (js/boolean.js), by anyone who read an outline that has one, a kept one too. Up to 0.5.1
 * they were put elsewhere, so who runs a saved script compares it before and after a line (src/agent/crossingPlace.js).
 */
export const secondTries = () => tries;
/** Add what was counted elsewhere: in a worker, or when a kept answer was made. @param {number} n */
export function addSecondTries(n) { tries += n; }

/**
 * The backend's boolean, with the per-master mark (Path.perMaster, #540) on each output path that has a node from a
 * marked path: a hatch's lines merged with others are still drawn for one master. With no mark it is the backend's own result.
 * @param {any[]} subject @param {any[]} clip @param {string} op
 */
function booleanWithMarks(subject, clip, op) {
  const r = backend.boolean(subject, clip, op);
  // Anything else would make the count no number, and stop every saved script that is run again.
  if (!Number.isInteger(r.second)) throw new Error(`The path-ops backend ${backend.name} did not say how many crossings it looked for a second time (second)`);
  addSecondTries(r.second);
  /** @type {Map<string, string>} node number -> mark; segment s7 ends at node n7 */
  const marks = new Map();
  for (const p of [...subject, ...clip]) if (p.perMaster) for (const q of p.points) if (q.kind === 'node') marks.set(q.id.slice(1), p.perMaster);
  if (!marks.size) return r;
  const markOf = (/** @type {any} */ src) => (src?.node ? [src.node] : src?.junction ? [src.junction.a, src.junction.b] : []).map((id) => marks.get(id.slice(1))).filter(Boolean);
  return { ...r, paths: r.paths.map((/** @type {any} */ p) => {
    const found = p.points.flatMap((/** @type {any} */ q) => markOf(r.source.get(q.id)));
    return found.length ? { ...p, perMaster: found.includes('hatch') ? 'hatch' : found[0] } : p;
  }) };
}

export const pathOps = {
  get backend() { return backend.name; },
  /** Replace the implementation. Returns the previous one. */
  use(next) {
    for (const k of ['name', 'boolean', 'fit', 'countsSecondTries']) if (!next?.[k]) throw new Error(`A path-ops backend needs ${k}`);
    const prev = backend;
    backend = next;
    return prev;
  },
  boolean(subject, clip, op = 'union') { return booleanWithMarks(subject, clip, op); },
  union(paths) { return booleanWithMarks(paths, [], 'union'); },
  fit(points, opts) { return backend.fit(points, opts); },
  cubicsToSpec,
};

// ------------------------------------------------------------ the ink outline

const inkCache = new WeakMap();

/**
 * The ink outline of a layer: the union of its closed paths, computed in
 * memory and never saved. Open paths pass through. Cached per layer object,
 * which is per layer revision because layers are immutable.
 *   { layer, source: Map(nodeId -> { node } | { junction } | { implied: segment }), changed }; implied: between two pieces
 *   of a quadratic curve that another path crosses, a node no file has and no answer may name
 */
export function inkOutline(layer) {
  const hit = inkCache.get(layer);
  if (hit && hit.backend === backend) { addSecondTries(hit.second); return hit; }
  const closed = layer.paths.filter((p) => p.closed);
  const open = layer.paths.filter((p) => !p.closed);
  const r = booleanWithMarks(closed, [], 'union');
  const out = {
    layer: { glyph: layer.glyph, masterId: layer.masterId, width: layer.width, seq: layer.seq, paths: [...r.paths, ...open] },
    source: r.source,
    changed: r.changed,
    second: r.second,
    backend,
  };
  inkCache.set(layer, out);
  return out;
}
