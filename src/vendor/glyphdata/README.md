# Glyphs' mark names (vendored data)

- What: names that Glyphs' glyph data files as marks. `names` are the 1,494 with category Mark and subcategory Nonspacing, and `altNames` their 442 alternative names (legacy spellings such as `dieresiscmb`). `combining` are the 203 with subcategory Spacing Combining, marks that attach to a letter and keep their width (`ta-kannada.below`), and `spacing` the 299 other marks (`acute`, `fatha-ar.isol`, `kha-kannada.below`); alternative names are in both. `letters` are the 214 names that are no mark, though the part before the dot, the first part of a ligature or the character looks like one (`aa-khmer`, `asciicircum`). `markCodes` are the 43 characters the data calls a mark though Unicode's class is no mark and no spacing accent (U+02C6), and `letterCodes` the 157 the other way round (U+005E). Nothing else from the file is kept.
- From: `glyphsLib/data/GlyphData.xml` in the PyPI package glyphsLib 6.17.2, read 28 December 2026. That file is Glyphs' own GlyphData.xml as glyphsLib ships it. SHA-256 of the source file: `0a966c73af0c104a8f402f80bb72a3f9df7bc1e8be7c031c2a5a692ddd7f6ca7`.
- Licence: MIT, Copyright (c) 2016 Georg Seifert (`LICENSE`, copied from `glyphsLib/data/GlyphData_LICENSE`).
- Used by: `src/export/markNames.js`, which the opening of a `.glyphs` file (a nonspacing mark gets width 0, as with glyphsLib's `to_ufo_glyph`) and the export of marks both ask.

To update: install the glyphsLib version wanted, then run from the repository

```sh
python3 -I scripts/make-mark-names.py <site-packages>/glyphsLib/data/GlyphData.xml > src/vendor/glyphdata/nonspacing-marks.json
```

and update the version, date, counts and hash above.
