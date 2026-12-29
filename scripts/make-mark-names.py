#!/usr/bin/env python3
"""Writes src/vendor/glyphdata/nonspacing-marks.json from Glyphs' own GlyphData.xml, as glyphsLib ships it (see the README there).

    python3 -I scripts/make-mark-names.py <site-packages>/glyphsLib/data/GlyphData.xml > src/vendor/glyphdata/nonspacing-marks.json

names, altNames: the nonspacing marks, by name and by alternative name. combining: the marks that attach and keep a width.
spacing, letters: other marks, and letters, whose name or character would make them one of those. placed: other marks that are a
form of a letter by their name, such as kha-kannada.below.
"""
import json
import sys
import unicodedata
import xml.etree.ElementTree as tree

root = tree.parse(sys.argv[1]).getroot()


def names(x):
    return [x.get('name'), *(s.strip() for s in (x.get('altNames') or '').split(',') if s.strip())]


def kind(x):
    if x.get('category') != 'Mark':
        return 'letter'
    return {'Nonspacing': 'nonspacing', 'Spacing Combining': 'combining'}.get(x.get('subCategory'), 'spacing')


glyphs = {}
for x in root:
    for n in names(x)[1:]:
        glyphs.setdefault(n, x)
for x in root:
    glyphs[x.get('name')] = x  # a name wins over an alternative name
kinds = {n: kind(x) for n, x in glyphs.items()}


def attaches(n):
    return kinds.get(n) in ('nonspacing', 'combining')


def mistaken(n, x):
    """Whether the part before the dot, the first part of a ligature or the character is such a mark."""
    base, code = n.split('.')[0], x.get('unicode')
    first, script = base.split('_')[0], base[base.find('-'):] if '-' in base else ''
    return (base != n and attaches(base)) or ('_' in base and (attaches(first) or attaches(first + script))) or bool(code and unicodedata.category(chr(int(code, 16))) == 'Mn')


main = [x.get('name') for x in root if kind(x) == 'nonspacing']


def of(k, test=lambda n, x: True):
    return sorted(n for n, x in glyphs.items() if kinds[n] == k and test(n, x))


json.dump({
    'names': main, 'altNames': [n for n in of('nonspacing') if n not in set(main)], 'combining': of('combining'),
    'spacing': of('spacing', mistaken), 'placed': of('spacing', lambda n, x: not mistaken(n, x) and not x.get('unicode')), 'letters': of('letter', mistaken),
}, sys.stdout, separators=(',', ':'))
print()
