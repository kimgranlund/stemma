// A triangle whose long side is a straight curve with both handles on its own nodes, where t runs unevenly, and what crosses it
// (#1358): for crossingPlace.test.js (where the crossings are) and crossingScripts.test.js (what a saved script says of them).
import { createSampleFont } from '../../src/data/sampleFont.js';
import { createSession } from '../../src/agent/session.js';
import { H, N } from './quadratics.js';

/** The handles of the long side, from (0, 300) to (300, 0): on both nodes, on one, straight or bent, and a plain curve. @type {Record<string, number[][]>} */
export const SIDES = { both: [[0, 300], [300, 0]], first: [[0, 300], [200, 60]], last: [[100, 240], [300, 0]], bentFirst: [[0, 300], [290, 250]], bentLast: [[10, 50], [300, 0]], ordinary: [[60, 290], [280, 120]] };
/** Its long side is s3. @param {number[][]} handles @param {number} k added to every id */
export const triangle = ([a, b], k = 0) => ({ id: `p${1 + k}`, closed: true, points: [N(`n${1 + k}`, 0, 0), N(`n${2 + k}`, 300, 0), H(`h${1 + k}`, b[0], b[1]), H(`h${2 + k}`, a[0], a[1]), N(`n${3 + k}`, 0, 300)] });
/** A bar across it. @param {number} y @param {number} high */
export const bar = (y, high = 5.3) => ({ id: 'p9', closed: true, points: [N('n91', -50, y), N('n92', 400, y), N('n93', 400, y + high), N('n94', -50, y + high)] });
/** @param {any} path */
export const turned = (path) => ({ ...path, points: [...path.points].reverse() });

/** The sample font with the triangle and a bar 20 units high in n, in both masters, opened once so that every session starts with the same ids. */
export function fontWithCrossing(side = 'both') {
  const font = createSampleFont();
  for (const L of Object.values(font.glyphs.n.layers)) Object.assign(L, { paths: [triangle(SIDES[side]), bar(45.3, 20)], components: [], treatments: [], anchors: [], seq: 100 });
  return /** @type {any} */ (createSession({ font: /** @type {any} */ (font), glyph: 'n' }).font);
}
