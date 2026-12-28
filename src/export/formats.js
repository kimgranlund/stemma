// The formats a project exports to, with the label and summary the menu, the CLI
// and the model's project tool show. src/store/files.js builds them.

/** fonts: a font per master and instance. variable: variable fonts, with cubics as CFF2 where flavor says so. @typedef {{ label: string, summary: string, fonts?: boolean, variable?: boolean, flavor?: 'cff' }} ExportFormat */

/** @type {Readonly<Record<string, ExportFormat>>} */
export const EXPORT_FORMATS = Object.freeze({
  zip: { label: '.stemma.zip', summary: 'the whole project folder as one file (cache left out); opens in Stemma' },
  ufo: { label: 'UFO zip', summary: 'the designspace and one UFO 3 per master, for fontmake, RoboFont, FontLab or Glyphs (via glyphsLib)' },
  glyphs: { label: '.glyphs (Glyphs 3)', summary: 'one Glyphs 3 file with every master; live treatments are drawn in; Stemma ids, anatomy tags and background layers stay behind' },
  glyphspackage: { label: '.glyphspackage (Glyphs 3)', summary: 'the same as a Glyphs 3 package folder (one file per glyph, kinder to version control), zipped; unzip it and open the folder in Glyphs 3' },
  otf: { label: 'OpenType (.otf)', summary: 'one CFF font per master and instance, zipped when there is more than one; live treatments drawn in, overlaps removed, kerning from kerning.plist', fonts: true },
  ttf: { label: 'TrueType (.ttf)', summary: 'one TrueType font per master and instance, zipped when there is more than one; curves converted to quadratics, live treatments drawn in, overlaps removed, kerning from kerning.plist', fonts: true },
  variable: { label: 'Variable font (.ttf)', summary: 'one variable TrueType font with every master and the designspace axes, the instances as named instances; live treatments drawn in, overlaps kept, kerning from every master', variable: true },
  'variable-otf': { label: 'Variable font (.otf)', summary: 'one variable font with every master and the designspace axes, the curves as drawn (CFF2) where the TrueType one has quadratics fitted to them; not every app draws one, so test it in each app the font is for', variable: true, flavor: 'cff' },
});
