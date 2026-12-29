// The names that link up to four styles of a family (name IDs 1 and 2), made from the family and the style as glyphsLib 6.17.2
// makes them: a port of builder/names.py (build_stylemap_names), read on 12 December 2026. And which of a font's other names a
// rename reaches (#1230; docs/design/stemma-project-folder.md, "A rename and the names that link styles").

/** glyphsLib's _get_linked_style and build_stylemap_names. @param {string | undefined} familyName @param {string} styleName @param {boolean} isBold @param {boolean} isItalic @param {string | undefined} linkStyle */
export function stylemapNames(familyName, styleName, isBold, isItalic, linkStyle) {
  const styleMapStyleName = [isBold ? 'bold' : '', isItalic ? 'italic' : ''].filter(Boolean).join(' ') || 'regular';
  let linked = linkStyle;
  if (!linked || linked === 'Regular') {
    const parts = [];
    let isRegular = !(isBold || isItalic), bold = isBold, italic = isItalic;
    for (const part of String(styleName).split(/\s+/).filter(Boolean).reverse()) {
      if (part === 'Regular' && isRegular) isRegular = false;
      else if (part === 'Bold' && bold) bold = false;
      else if ((part === 'Italic' || part === 'Oblique') && italic) italic = false;
      else parts.unshift(part);
    }
    linked = parts.join(' ');
  }
  return { styleMapFamilyName: linked ? `${familyName ?? ''} ${linked}` : familyName, styleMapStyleName };
}

/** PostScript name: printable ASCII without spaces or []{}()<>/%, at most 63 characters. @param {string} s */
export function postscriptName(s) {
  return s.normalize('NFKD').replace(/[^\x21-\x7e]|[[\](){}<>/%]/g, '').slice(0, 63);
}

/** Whether a style is a bold and an italic one, by its name as an import reads a master's (glyphsLib 6.17.2 builder/names.py), or by its lean. @param {string} style @param {boolean} [leans] */
export const styleFlags = (style, leans = false) => ({ bold: /^Bold( Italic| Oblique)?$/.test(style), italic: leans || /(^|\s)(Italic|Oblique)(\s|$)/.test(style) });

/**
 * The names a master, an instance or a variable font holds beside its family and style, each absent where it holds none.
 * @typedef {{ family?: string | null, style?: string | null, preferredFamily?: string | null, preferredStyle?: string | null, postscript?: string | null }} HeldNames
 */

/**
 * What a rename makes of the names held: names, with null for one that goes; followed and kept, how many were made of the old
 * names and how many say something else. The two that link styles count as one.
 * @typedef {{ names: HeldNames, followed: number, kept: number }} Renamed
 */

/** @param {HeldNames} held @param {[boolean, HeldNames][]} each whether a name held was made of the old names, and what it becomes @returns {Renamed} */
const renamed = (held, each) => ({ names: Object.assign({ ...held }, ...each.map(([made, to]) => (made ? to : {}))), followed: each.filter(([made]) => made).length, kept: each.filter(([made]) => !made).length });

/**
 * A new family name (#1230): a style-map family, a preferred family and a PostScript name that are made of the old one follow, and any other is kept.
 * @param {HeldNames} held @param {{ from: string, to: string, style: string }} names style: the style the PostScript name was made with
 */
export function renameFamily(held, { from, to, style }) {
  const { family, preferredFamily, postscript } = held;
  return renamed(held, [
    ...(family == null ? [] : [/** @type {[boolean, HeldNames]} */ ([family === from || family.startsWith(`${from} `), { family: to + family.slice(from.length) }])]),
    ...(preferredFamily == null ? [] : [/** @type {[boolean, HeldNames]} */ ([preferredFamily === from, { preferredFamily: to }])]),
    ...(postscript == null ? [] : [/** @type {[boolean, HeldNames]} */ ([postscript === postscriptName(`${from}-${style}`), { postscript: postscriptName(`${to}-${style}`) }])]),
  ]);
}

/** @param {string} family @param {string} style @param {{ bold: boolean, italic: boolean }} flags */
const linkOf = (family, style, { bold, italic }) => stylemapNames(family, style, bold, italic, undefined);

/** Whether the names held that link styles are the ones an import makes. @param {HeldNames} held @param {ReturnType<typeof stylemapNames>} made */
const isMade = ({ family, style }, made) => (family == null || family === made.styleMapFamilyName) && (style == null || style === made.styleMapStyleName);

/**
 * A new style name (#1230): the names that link styles follow where they are what an import makes of the old style, and the family of them alone where
 * the file set bold or italic by hand; a preferred style and a PostScript name follow where they are made of the old one.
 * @param {HeldNames} held @param {{ family: string, from: string, to: string, leans?: boolean, master?: boolean }} names
 *   master: a master that is upright now holds none, as after an import
 */
export function renameStyle(held, { family, from, to, leans = false, master = false }) {
  const now = styleFlags(to, leans), is = linkOf(family, to, now), { family: f, style: s, preferredStyle, postscript } = held;
  /** @type {[boolean, HeldNames][]} */
  const each = [];
  if (f != null || s != null) {
    const set = { bold: /bold/.test(s ?? ''), italic: /italic/.test(s ?? '') };
    if (!isMade(held, linkOf(family, from, styleFlags(from, leans)))) each.push([f != null && f === linkOf(family, from, set).styleMapFamilyName, { family: linkOf(family, to, set).styleMapFamilyName }]);
    else each.push([true, master && !now.italic ? { family: null, style: null } : { ...(f == null ? {} : { family: is.styleMapFamilyName }), ...(s == null ? {} : { style: is.styleMapStyleName }) }]);
  }
  if (preferredStyle != null) each.push([preferredStyle === from, { preferredStyle: to }]);
  if (postscript != null) each.push([postscript === postscriptName(`${family}-${from}`), { postscript: postscriptName(`${family}-${to}`) }]);
  return renamed(held, each);
}

/**
 * The names of a master that starts as a copy of another (#1230): its donor's, as a rename to its own name makes them, and none where the
 * donor's were chosen, since those would put both in one place.
 * @param {HeldNames} held the donor's @param {{ family: string, from: string, to: string, leans?: boolean }} names @returns {HeldNames}
 */
export function namesOfCopy(held, names) {
  const { family, from, leans } = names, r = renameStyle(held, { ...names, master: true }).names;
  return {
    ...r, ...(isMade(held, linkOf(family, from, styleFlags(from, leans))) ? {} : { family: null, style: null }),
    ...(held.preferredStyle === from ? {} : { preferredStyle: null }), ...(held.postscript === postscriptName(`${family}-${from}`) ? {} : { postscript: null }),
  };
}

/** The operations that can change a name which other names are made of. @type {Record<string, readonly string[]>} */
const RENAMES = { setFamilyName: ['familyName'], setInstance: ['familyName', 'styleName'], setMaster: ['name'], addMaster: ['name'] };

/** Whether a step gives a new name, or a new master, so that it asks which names follow. @param {{ op: string, args?: Record<string, unknown> }} step */
export const isRename = (step) => (RENAMES[step.op] ?? []).some((k) => step.args?.[k] != null);

/** The steps of an act from before names followed a rename, which leave them as they are; a step that says `links` itself is as it says. @template {{ op: string, args?: Record<string, unknown> }} S @param {S[]} steps @returns {S[]} */
export const keepingLinks = (steps) => steps.map((step) => (isRename(step) && step.args?.links === undefined ? { ...step, args: { ...step.args, links: 'keep' } } : step));
