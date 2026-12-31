// Whether a glyph that comes in as a whole record has numbers where a glyph has numbers (#1322). A font's own files are read
// number by number; a saved proposal, or a restoreGlyphs step from anywhere, brings the record as it was written, and text in
// the place of a coordinate would be drawn, measured and written on as text.
//
// Spacing links, glyph axes, a part layer's place and a component's values are not looked at: a font's own files bring those
// as they are written ("60" is read as 60), so a font that opens could not be restored. What uses them does sums with them.

/** @import { Glyph, Layer } from './types.js' */

/** A value left out is no fault here: what reads it has its own default. @param {unknown} v */
const isOdd = (v) => v != null && !Number.isFinite(v);

/** @param {string} what @param {unknown} v */
const said = (what, v) => `${what} is ${(JSON.stringify(v) ?? String(v)).slice(0, 40)}, not a number`;

/** The first of some named values that is no number, in words. @param {[string, unknown][]} values @returns {string | null} */
function firstOdd(values) {
  const odd = values.find(([, v]) => isOdd(v));
  return odd ? said(...odd) : null;
}

/** @param {string} what @param {unknown} v @returns {[string, unknown][]} */
const each = (what, v) => (v != null && typeof v === 'object' ? Object.entries(v).map(([k, x]) => [`${what} ${k}`, x]) : [[what, v]]);

/** @param {Partial<Layer> | null | undefined} layer @returns {string | null} */
function oddInLayer(layer) {
  if (!layer) return null;
  for (const p of layer.paths ?? []) for (const q of p.points ?? []) if (isOdd(q.x) || isOdd(q.y)) return isOdd(q.x) ? said(`x of ${q.id}`, q.x) : said(`y of ${q.id}`, q.y);
  return firstOdd([
    ['the width', layer.width], ['the height', layer.height], ['the id counter', layer.seq],
    ...(layer.components ?? []).flatMap((c) => each(`${c.id}: transform`, c.transform)),
    ...(layer.anchors ?? []).flatMap((a) => /** @type {[string, unknown][]} */ ([[`x of the anchor ${a.name}`, a.x], [`y of the anchor ${a.name}`, a.y]])),
  ]);
}

/** What in a glyph's record is no number and should be, in words; null when it is sound. @param {Partial<Glyph>} g @returns {string | null} */
export function oddNumberIn(g) {
  for (const l of [...Object.values(g.layers ?? {}), ...Object.values(g.intermediates ?? {}), ...Object.values(g.smartLayers ?? {}).flat()]) {
    const odd = oddInLayer(l);
    if (odd) return odd;
  }
  return firstOdd([...each('the code point', g.unicodes), ['the color label', g.label]]);
}

/** The same for a master: its place, metrics and zones. @param {{ location?: unknown, metrics?: unknown, zones?: unknown }} m @returns {string | null} */
export const oddNumberInMaster = (m) => firstOdd([...each('the place on', m.location), ...each('the metric', m.metrics), ...each('the zone at', m.zones)]);
