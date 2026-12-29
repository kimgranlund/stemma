# Glyphs' nonspacing mark names (vendored data)

- What: the names of every glyph that Glyphs' glyph data files as category Mark, subcategory Nonspacing (1,494 names), and their alternative names (442 more, legacy spellings such as `dieresiscmb`); and, as `spacing`, the 22 names it files as a letter or a spacing mark though their base name or first part is such a mark (`fatha-ar.isol`), added 28 December 2026 from the same file. Nothing else from the file is kept.
- From: `glyphsLib/data/GlyphData.xml` in the PyPI package glyphsLib 6.17.2, read 13 December 2026. That file is Glyphs' own GlyphData.xml as glyphsLib ships it. SHA-256 of the source file: `0a966c73af0c104a8f402f80bb72a3f9df7bc1e8be7c031c2a5a692ddd7f6ca7`.
- Licence: MIT, Copyright (c) 2016 Georg Seifert (`LICENSE`, copied from `glyphsLib/data/GlyphData_LICENSE`).
- Used by: `src/export/marks.js`, which goes by it for a form with no character of its own, and `src/store/glyphsApp/readGlyphs.js`, which gives a mark with no code point of its own (Rubik's `dotabove-ar`) zero width on import, as glyphsLib's `to_ufo_glyph` does when its glyph data names the glyph a nonspacing mark.

To update: install the glyphsLib version wanted, then run, from an empty folder,

```sh
python3 -I -c "import xml.etree.ElementTree as E,json,sys; r=E.parse(sys.argv[1]).getroot(); alt=lambda x: [s.strip() for s in (x.get('altNames') or '').split(',') if s.strip()]; ns=lambda x: x.get('subCategory')=='Nonspacing' and x.get('category')=='Mark'; n=[x.get('name') for x in r if ns(x)]; a=sorted({s for x in r if ns(x) for s in alt(x)}-set(n)); m={*n,*a}; b=lambda s: s.split('.')[0]; o=sorted(s for s in {s for x in r if not ns(x) for s in [x.get('name'),*alt(x)]}-m if b(s) in m or b(s).split('_')[0] in m); print(json.dumps({'names':n,'altNames':a,'spacing':o},separators=(',',':')))" <site-packages>/glyphsLib/data/GlyphData.xml > nonspacing-marks.json
```

and update the version, date and hash above.
