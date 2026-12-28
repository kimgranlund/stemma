# Writes test/fixtures/export/expected-variable.json: what fontmake's variable font of
# test/fixtures/export (the designspace scripts/make-export-fixture.py writes) holds,
# for test/export-variable.test.js. It does not touch the sources.
#
# For the fvar axes and named instances, the avar segments and the STAT axes, and at
# each of a set of user locations (every master, every instance and two locations
# between them): every glyph's advance, area and bounds and every kerning pair, read
# from the font fontTools' instancer makes at that location (overlaps kept).
#
# Under `cff2`: the tables of the same font with cubic outlines (-o variable-cff2), and what it
# gives at those locations, its outlines at a location by fontTools' own glyph set.
#
# Under `ends`: what the variable font gives of the same sources, changed in a copy, where an axis ends past
# its last master (Weight goes on to 1000) and O has no drawing in the two heaviest masters.
# Under `instances`: the static fonts of such sources, with O missing in other masters too.
#
# Needs `pip install fontmake` (fontmake 3.12.2 / fontTools 4.69.1 when written).
# Run from the repository root: python3 scripts/make-variable-fixture.py
import os, json, plistlib, re, shutil, subprocess, tempfile
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools.pens.areaPen import AreaPen
from fontTools.pens.boundsPen import BoundsPen

root = 'test/fixtures/export'

def pair_value(font, left, right):
    """The x advance the font's kern feature gives a pair (PairPos format 1 or 2, first subtable that applies)."""
    gpos = font.get('GPOS')
    if not gpos: return 0
    t = gpos.table
    total = 0
    for lookup in t.LookupList.Lookup:
        for st in lookup.SubTable:
            if getattr(st, 'ExtSubTable', None) is not None: st = st.ExtSubTable
            cov = st.Coverage.glyphs
            if left not in cov: continue
            if st.Format == 1:
                rec = next((r for r in st.PairSet[cov.index(left)].PairValueRecord if r.SecondGlyph == right), None)
                if rec is None: continue
                total += getattr(rec.Value1, 'XAdvance', 0) or 0
                break
            c1 = st.ClassDef1.classDefs.get(left, 0) if st.ClassDef1 else 0
            c2 = st.ClassDef2.classDefs.get(right, 0) if st.ClassDef2 else 0
            total += getattr(st.Class1Record[c1].Class2Record[c2].Value1, 'XAdvance', 0) or 0
            break
    return total

def at(path, loc):
    whole = TTFont(path)
    cff2 = whole.getGlyphSet(location=loc) if 'CFF2' in whole else None
    f = instancer.instantiateVariableFont(TTFont(path), loc, overlap=instancer.OverlapMode.KEEP_AND_DONT_SET_FLAGS)
    gs = cff2 or f.getGlyphSet()
    glyphs = {}
    for g in f.getGlyphOrder():
        ap = AreaPen(gs); gs[g].draw(ap)
        bp = BoundsPen(gs); gs[g].draw(bp)
        glyphs[g] = {'advance': f['hmtx'][g][0], 'area': round(ap.value, 1), 'bounds': [round(v, 2) for v in bp.bounds] if bp.bounds else None}
    order = f.getGlyphOrder()
    kern = {f'{l} {r}': v for l in order for r in order if (v := pair_value(f, l, r))}
    metrics = {'strikeoutSize': f['OS/2'].yStrikeoutSize, 'underlineThickness': f['post'].underlineThickness, 'xHeight': f['OS/2'].sxHeight, 'hheaAscender': f['hhea'].ascent}
    return {'glyphs': glyphs, 'kerning': kern, 'metrics': metrics}

LOCATIONS = [
    {'wght': 400, 'wdth': 100}, {'wght': 600, 'wdth': 100}, {'wght': 900, 'wdth': 100},   # masters
    {'wght': 400, 'wdth': 75}, {'wght': 900, 'wdth': 75},
    {'wght': 500, 'wdth': 100}, {'wght': 700, 'wdth': 85}, {'wght': 800, 'wdth': 75},     # instances
    {'wght': 250, 'wdth': 90}, {'wght': 750, 'wdth': 80},                                 # between
]

ENDS = [{'wght': w, 'wdth': d} for w in (600, 610, 750, 900, 950, 1000) for d in (100, 80)]

# The masters that have no drawing of O, per case, for the static fonts: both at the heavy end, the corner alone, the narrow ones.
CASES = {'heavy': ('Black', 'BlackCondensed'), 'corner': ('BlackCondensed',), 'narrow': ('Condensed', 'BlackCondensed')}
DESIGN = {400: 80, 600: 140, 750: 170, 900: 200, 950: 220, 1000: 240}
STATIC = [{'wght': w, 'wdth': d} for w in DESIGN for d in (100, 80, 75)]

def short_font(tmp, case, styles, output):
    """fontmake's font, or its folder of instances, of the sources with Weight going on to 1000 and no O in these styles."""
    copy = os.path.join(tmp, f'{case}-{output}')
    shutil.copytree(root, copy)
    for style in styles:
        contents = os.path.join(copy, f'Exp-{style}.ufo', 'glyphs', 'contents.plist')
        with open(contents, 'rb') as fh: names = plistlib.load(fh)
        os.remove(os.path.join(os.path.dirname(contents), names.pop('O')))
        with open(contents, 'wb') as fh: plistlib.dump(names, fh)
    ds = os.path.join(copy, 'Exp.designspace')
    with open(ds) as fh: text = fh.read()
    for was, now in (('maximum="900" default="400"', 'maximum="1000" default="400"'), ('<map input="900" output="200"/>', '<map input="900" output="200"/><map input="1000" output="240"/>')):
        assert text.count(was) == 1, was
        text = text.replace(was, now)
    if output == 'otf':
        rows = ''.join(f'<instance familyname="Exp" stylename="At{l["wght"]}x{l["wdth"]}" filename="instances/At{l["wght"]}x{l["wdth"]}.ufo"><location><dimension name="Weight" xvalue="{DESIGN[l["wght"]]}"/><dimension name="Width" xvalue="{l["wdth"]}"/></location></instance>' for l in STATIC)
        text, n = re.subn(r'<instances>.*</instances>', f'<instances>{rows}</instances>', text, flags=re.S)
        assert n == 1
    with open(ds, 'w') as fh: fh.write(text)
    made = os.path.join(copy, 'out')
    subprocess.run(['fontmake', '-m', ds, '-o', output, *(['-i', '--keep-overlaps'] if output == 'otf' else []), '--output-dir', made], check=True, capture_output=True)
    return made if output == 'otf' else os.path.join(made, 'Exp-VF.ttf')

def static_at(folder):
    """The advance and bounds of O and H in each instance fontmake built."""
    rows = []
    for loc in STATIC:
        f = TTFont(next(os.path.join(folder, n) for n in os.listdir(folder) if n.endswith(f'-At{loc["wght"]}x{loc["wdth"]}.otf')))
        gs, row = f.getGlyphSet(), {'location': loc}
        for g in ('O', 'H'):
            bp = BoundsPen(gs); gs[g].draw(bp)
            row[g] = [f['hmtx'][g][0], *(round(v, 2) for v in bp.bounds)]
        rows.append(row)
    return rows

with tempfile.TemporaryDirectory() as tmp:
    subprocess.run(['fontmake', '-m', f'{root}/Exp.designspace', '-o', 'variable', '--output-dir', tmp], check=True, capture_output=True)
    path = os.path.join(tmp, 'Exp-VF.ttf')
    f = TTFont(path)
    name = f['name']
    out = {
        '_': 'Generated by scripts/make-variable-fixture.py from fontmake %s; do not edit.' % subprocess.run(['fontmake', '--version'], capture_output=True, text=True).stdout.strip(),
        'fileName': 'Exp-VF.ttf',
        'glyphOrder': f.getGlyphOrder(),
        'axes': [{'tag': a.axisTag, 'min': a.minValue, 'default': a.defaultValue, 'max': a.maxValue, 'name': name.getDebugName(a.axisNameID)} for a in f['fvar'].axes],
        'instances': [{'name': name.getDebugName(i.subfamilyNameID), 'coords': i.coordinates} for i in f['fvar'].instances],
        'avar': {tag: [[k, v] for k, v in sorted(seg.items())] for tag, seg in f['avar'].segments.items()},
        'stat': {'axes': [r.AxisTag for r in f['STAT'].table.DesignAxisRecord.Axis], 'axisValues': f['STAT'].table.AxisValueCount, 'elidedFallbackNameID': f['STAT'].table.ElidedFallbackNameID},
        'tables': sorted(t for t in f.keys() if t != 'GlyphOrder'),
        'locations': [{'location': loc, **at(path, loc)} for loc in LOCATIONS],
    }
    subprocess.run(['fontmake', '-m', f'{root}/Exp.designspace', '-o', 'variable-cff2', '--output-dir', tmp], check=True, capture_output=True)
    path = os.path.join(tmp, 'Exp-VF.otf')
    out['cff2'] = {'fileName': 'Exp-VF.otf', 'tables': sorted(t for t in TTFont(path).keys() if t != 'GlyphOrder'), 'locations': [{'location': loc, **at(path, loc)} for loc in LOCATIONS]}
    out['ends'] = [{'location': loc, **at(short_font(tmp, 'ends', ('Black', 'BlackCondensed'), 'variable'), loc)} for loc in ENDS]
    out['instances'] = {case: static_at(short_font(tmp, case, styles, 'otf')) for case, styles in CASES.items()}
with open(f'{root}/expected-variable.json', 'w') as fh:
    json.dump(out, fh, indent=1, sort_keys=True)
print('wrote', len(out['locations']), 'locations')
