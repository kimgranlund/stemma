// The names that link up to four styles of a family (name IDs 1 and 2), made from the family and the style as glyphsLib 6.17.2
// makes them: a port of builder/names.py (build_stylemap_names), read on 12 December 2026.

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
