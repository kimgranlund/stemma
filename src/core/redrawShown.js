// What a redraw does besides drawing, as data, and the lines that say it (#875; docs/design/chat-commands.md, "An MCP client proposes a redraw").
//
// Glyphs, masters and layers are kept by id, and the names are read from the font when a line is made. So what was shown can be compared
// with what the same redraw would do later, and a rename in between changes neither. Compare by glyph and layer, not by place in the
// list, which follows the order of the glyphs; `name` is only for a glyph that is gone since.
//
//   respacedIn(from, to, names)         -> the layers whose width or sidebearings changed between two fonts
//   respacedLine(font, r, layerName)    -> one of them in words
//   redrawLines(font, shown)            -> all that a redraw does besides drawing, a line each, for a person

import { everyLayer, glyphNamed, layerMetrics, targetLabel, targetSpelling } from './model.js';
import { glyphNameOf } from './ids.js';
/** @import { Font } from './types.js' */

/** A glyph by its id, and the name it had. @typedef {{ glyph: string, name: string }} Shown */
/** A layer's width and sidebearings, null where it draws nothing. @typedef {{ width: number, left: number | null, right: number | null }} Spacing */
/** A layer that a redraw spaced again, by its target. @typedef {Shown & { layer: string, before: Spacing, after: Spacing }} Respaced */
/** Node or treatment ids by master id. @typedef {Record<string, string[]>} ByMaster */
/**
 * What happens to the corrections made by hand on one letter: kept on the new drawing or drawn over; and of those kept, the ones too
 * small to show on it and the bends too slight to.
 * @typedef {Shown & { corrections: 'kept' | 'drawnOver', small?: ByMaster, slight?: ByMaster }} Corrected
 */
/**
 * A letter that was asked for and is not drawn, with the layers that are the reason: corrections made by hand on a letter that was not
 * named, live treatments that would lose their targets, the ones that would stop drawing, or layers besides the masters'.
 * @typedef {Shown & { layers: string[] } & ({ reason: 'edited' | 'treatments' | 'layers' } | { reason: 'stops', treatments: ByMaster })} LeftOut
 */
/** @typedef {{ corrected: Corrected[], respaced: Respaced[], leftOut: LeftOut[] }} RedrawShown */

/** A number as a line prints it, to a tenth of a unit. @param {number | null} v */
const tenth = (v) => (v === null ? 'none' : String(Math.round(v * 10) / 10));
const sides = (/** @type {Spacing} */ s) => `${tenth(s.left)} ${tenth(s.right)}`;

/**
 * The layers whose width or sidebearings differ between two fonts, seen to a tenth of a unit, which is what a line prints.
 * @param {Font} from @param {Font} to @param {string[]} names @returns {Respaced[]}
 */
export function respacedIn(from, to, names) {
  return names.flatMap((name) => {
    const g = glyphNamed(from, name), now = glyphNamed(to, name);
    if (!g || !now) return [];
    const was = new Map(everyLayer(g));
    return everyLayer(now).flatMap(([layer, l]) => {
      const old = was.get(layer);
      if (!old) return [];
      const [before, after] = [layerMetrics(old, from), layerMetrics(l, to)].map(({ width, left, right }) => ({ width, left, right }));
      return tenth(before.width) === tenth(after.width) && sides(before) === sides(after) ? [] : [{ glyph: now.id ?? '', name, layer, before, after }];
    });
  });
}

/** The name a glyph has now; the one it had, where it is gone. @param {Font} font @param {Shown} shown */
const nameNow = (font, { glyph, name }) => glyphNameOf(font, glyph, name) ?? name;

/**
 * One respaced layer: 'H in Bold: width 740 to 680, sidebearings 80 80 to 50 50'.
 * @param {Font} font @param {Respaced} r @param {(font: Font, target: string) => string} [layerName] how a layer is named: as it is typed, or as people read it
 */
export function respacedLine(font, r, layerName = targetSpelling) {
  const { layer, before, after } = r;
  const width = tenth(before.width) === tenth(after.width) ? [] : [`width ${tenth(before.width)} to ${tenth(after.width)}`];
  const bearings = sides(before) === sides(after) ? [] : [`sidebearings ${sides(before)} to ${sides(after)}`];
  return `${nameNow(font, r)} in ${layerName(font, layer)}: ${[...width, ...bearings].join(', ')}`;
}

/** Ids by master in words, 'n3, n4 in Light; n3 in Bold', and how many. @param {Font} font @param {ByMaster | undefined} by */
function idsIn(font, by = {}) {
  const held = Object.entries(by).filter(([, ids]) => ids.length);
  return { count: held.reduce((n, [, ids]) => n + ids.length, 0), text: held.map(([mid, ids]) => `${ids.join(', ')} in ${targetLabel(font, mid)}`).join('; ') };
}

/** @param {Font} font @param {LeftOut} l */
function leftOutLine(font, l) {
  const name = nameNow(font, l), layers = l.layers.map((t) => targetLabel(font, t)).join(', ');
  if (l.reason === 'stops') {
    const { count, text } = idsIn(font, l.treatments);
    return `${name} is left out: a redraw would stop its live treatment${count > 1 ? 's' : ''} ${text} from drawing`;
  }
  return `${name} is left out: ${{
    edited: `it was corrected by hand in ${layers}. Asked for by its name, it keeps the corrections`,
    treatments: `a redraw would leave its live treatments in ${layers} without their targets`,
    layers: `a redraw would draw over its intermediate or smart layers (${layers})`,
  }[l.reason]}`;
}

/**
 * What a redraw does besides drawing the letters: the corrections it keeps, draws over or loses, the letters it leaves out and the
 * spacing it changes. Spacing is last: it can have many lines, and a long list is cut.
 * @param {Font} font @param {RedrawShown} shown @returns {string[]}
 */
export function redrawLines(font, { corrected, respaced, leftOut }) {
  return [
    ...corrected.flatMap((c) => {
      const name = nameNow(font, c), small = idsIn(font, c.small), slight = idsIn(font, c.slight);
      const but = small.count ? `, except ${small.text}: too small to show on the new drawing` : '';
      return [
        c.corrections === 'kept' ? `${name} keeps the corrections made by hand${but}` : `${name} loses the corrections made by hand: it is drawn over them`,
        ...(slight.count ? [`${name} has a smooth curve from now on at ${slight.text}: the bend there is too slight to show on the new drawing`] : []),
      ];
    }),
    ...leftOut.map((l) => leftOutLine(font, l)),
    ...respaced.map((x) => respacedLine(font, x, targetLabel)),
  ];
}
