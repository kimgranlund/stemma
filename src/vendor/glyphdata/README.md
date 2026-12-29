# Glyphs' nonspacing mark names (vendored data)

- What: names of glyphs that Glyphs' glyph data files as marks. `names` are the 1,494 with category Mark and subcategory Nonspacing, and `altNames` their 442 alternative names (legacy spellings such as `dieresiscmb`). `combining` are the 203 names, alternative ones included, with subcategory Spacing Combining: marks that attach to a letter and keep their width (`kha-kannada.below`). `spacing` and `letters` are the other marks, and the letters, that would be taken for one of those by the part before the dot, by the first part of a ligature or by their character (`fatha-ar.isol`, `aa-khmer`). `placed` are the forms of a letter that it calls a spacing mark (`kha-kannada.below`). Nothing else from the file is kept.
- From: `glyphsLib/data/GlyphData.xml` in the PyPI package glyphsLib 6.17.2, read 13 December 2026. That file is Glyphs' own GlyphData.xml as glyphsLib ships it. SHA-256 of the source file: `0a966c73af0c104a8f402f80bb72a3f9df7bc1e8be7c031c2a5a692ddd7f6ca7`.
- Licence: MIT, Copyright (c) 2016 Georg Seifert (`LICENSE`, copied from `glyphsLib/data/GlyphData_LICENSE`).
- Used by: `src/export/markNames.js`, which the opening of a `.glyphs` file (a nonspacing mark gets width 0, as with glyphsLib's `to_ufo_glyph`) and the export of marks both ask.

To update: install the glyphsLib version wanted, then run from the repository

```sh
python3 -I scripts/make-mark-names.py <site-packages>/glyphsLib/data/GlyphData.xml > src/vendor/glyphdata/nonspacing-marks.json
```

and update the version, date, counts and hash above.
