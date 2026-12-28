// What a .glyphs file holds once it is parsed (openstep.js), in the names of Glyphs 3; a Glyphs 2 file has the same after
// upgradeGlyphs2 (glyphs2.js). Every value in the file is text, a list or a dictionary, so a number is still text here
// until numberOr or numberOrText reads it. Types only.
//
// Exports: none at run time.

/** @import { UnreadNumber } from '../../formats/plist.js' */
/** A number of the file: its text, a number the upgrade from Glyphs 2 has read, or the mark that it could not. @typedef {string | number | UnreadNumber} GlyphsNumber */
/** @typedef {{ name: string, value?: unknown, disabled?: unknown }} GlyphsParam */
/** implicit: not a key of the file, the user location of an axis that a Glyphs 2 file never named (glyphs2.js). @typedef {{ name: string, tag: string, hidden?: unknown, implicit?: number }} GlyphsAxis */
/** @typedef {{ id: string, name?: string, axesValues?: GlyphsNumber[], metricValues?: { pos?: GlyphsNumber }[], customParameters?: GlyphsParam[] }} GlyphsMaster */
/** x, y, the kind with an s for smooth, and what the node has with it. @typedef {[GlyphsNumber, GlyphsNumber, string?, Record<string, unknown>?]} GlyphsNode */
/** A path has nodes and a component has ref. @typedef {{ nodes?: GlyphsNode[], closed?: unknown, ref?: string, transform?: GlyphsNumber[], pos?: GlyphsNumber[], scale?: GlyphsNumber[], angle?: GlyphsNumber, slant?: unknown, piece?: Record<string, GlyphsNumber>, smartComponentValues?: unknown }} GlyphsShape */
/** Per axis in axis order the least and the greatest value, or null for none. @typedef {(number | UnreadNumber | null)[][]} AxisRules */
/** _rules, _from, _synthesized: added by the bracket layers' preflight (brackets.js). @typedef {{ layerId: string, associatedMasterId?: string, name?: string, width?: GlyphsNumber, shapes?: GlyphsShape[], anchors?: { name: string, pos?: GlyphsNumber[] }[], partSelection?: Record<string, unknown>, attr?: { coordinates?: GlyphsNumber | GlyphsNumber[], axisRules?: unknown }, _rules?: AxisRules | null, _from?: string, _synthesized?: boolean }} GlyphsLayer */
/** @typedef {{ glyphname: string, unicode?: GlyphsNumber | GlyphsNumber[], category?: string, subCategory?: string, export?: unknown, kernLeft?: string, kernRight?: string, color?: unknown, note?: unknown, tags?: unknown, partsSettings?: { name: string, bottomValue?: GlyphsNumber, topValue?: GlyphsNumber }[], layers?: GlyphsLayer[] }} GlyphsGlyph */
/** values: by language. @typedef {{ key: string, value?: unknown, values?: { language: string, value: unknown }[] }} GlyphsProperty */
/** @typedef {{ name?: string, type?: string, axesValues?: GlyphsNumber[], weightClass?: unknown, widthClass?: unknown, exports?: unknown, active?: unknown, isBold?: unknown, isItalic?: unknown, linkStyle?: string, properties?: GlyphsProperty[], customParameters?: GlyphsParam[] }} GlyphsInstance */
/** Left side, then right side, by group or glyph. @typedef {Record<string, Record<string, GlyphsNumber>>} GlyphsKerning */
/** What a feature, a prefix or a class has. @typedef {{ name?: string, tag?: string, code?: string, disabled?: unknown, automatic?: string }} GlyphsCode */
/** The parsed file. @typedef {{ fontMaster: GlyphsMaster[], familyName?: string, unitsPerEm?: GlyphsNumber, versionMajor?: GlyphsNumber, versionMinor?: GlyphsNumber, date?: string, axes?: GlyphsAxis[], metrics?: { type: string }[], properties?: GlyphsProperty[], customParameters?: GlyphsParam[], instances?: GlyphsInstance[], glyphs?: GlyphsGlyph[], classes?: GlyphsCode[], featurePrefixes?: GlyphsCode[], features?: GlyphsCode[], kerningLTR?: Record<string, GlyphsKerning>, kerningRTL?: unknown, kerningVertical?: unknown }} GlyphsDoc */

export {};
