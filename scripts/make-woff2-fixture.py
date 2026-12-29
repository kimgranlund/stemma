# Writes test/fixtures/export/expected-woff2.json: the SHA-256 of each .woff2 that Stemma packs of the fixture's fonts
# (test/fixtures/woff2Fonts.mjs), once fontTools has unpacked it and found the font that went in (issue #1197): every table
# byte for byte, but head, where only bit 11 of the flags and the checksum adjustment differ, as the format asks, and glyf
# with loca, which fontTools writes anew with other padding and repeated flags: there every glyph's points, contours, flags
# and components. The test packs them again and compares the digests, so CI needs no fontTools.
#
# Needs `pip install fonttools brotli` (fontTools 4.69.1 when written, 28 December 2026) and Node 24. From the repository root:
#   python3 scripts/make-woff2-fixture.py
import hashlib, json, os, subprocess, tempfile
from fontTools.ttLib import TTFont

OVERLAP_SIMPLE = 0x40

def outlines(path):
    glyf = TTFont(path)['glyf']
    out = {}
    for name in glyf.glyphOrder:
        g = glyf[name]
        box = [getattr(g, k, None) for k in ('xMin', 'yMin', 'xMax', 'yMax')]
        if g.isComposite():
            out[name] = (box, [(c.getComponentInfo(), c.flags) for c in g.components], g.program.getBytecode() if hasattr(g, 'program') else b'')
        elif g.numberOfContours > 0:
            out[name] = (box, list(g.coordinates), list(g.flags), list(g.endPtsOfContours), g.program.getBytecode())
        else:
            out[name] = None
    return out

def tables(path):
    font = TTFont(path)
    return {tag: font.reader[tag] for tag in font.reader.keys()}

out, overlaps = {}, 0
with tempfile.TemporaryDirectory() as tmp:
    subprocess.run(['node', 'test/fixtures/woff2Fonts.mjs', tmp], check=True)
    for name in sorted(n for n in os.listdir(tmp) if not n.endswith('.woff2')):
        plain, packed = os.path.join(tmp, name), os.path.join(tmp, name + '.woff2')
        a, b = tables(plain), tables(packed)
        assert a.keys() == b.keys(), f'{name}: the tables are {sorted(b)}, not {sorted(a)}'
        for tag in a:
            if tag not in ('head', 'glyf', 'loca'):
                assert a[tag] == b[tag], f'{name}: {tag} came back different'
        if 'glyf' in a:
            assert outlines(plain) == outlines(packed), f'{name}: an outline came back different'
        # head: checkSumAdjustment is bytes 8 to 11, flags bytes 16 and 17; bit 11 is 0x08 of the first.
        want, got = bytearray(a['head']), bytearray(b['head'])
        want[16] |= 0x08
        want[8:12] = got[8:12] = b'\0\0\0\0'
        assert want == got, f'{name}: head differs in more than bit 11 and the checksum adjustment'
        if 'glyf' in a:
            glyf = TTFont(plain)['glyf']
            overlaps += sum(1 for g in glyf.glyphOrder if glyf[g].numberOfContours > 0 and glyf[g].flags[0] & OVERLAP_SIMPLE)
        with open(packed, 'rb') as f:
            out[name] = hashlib.sha256(f.read()).hexdigest()
assert overlaps, 'no glyph of these fonts has OVERLAP_SIMPLE set, so nothing here shows that it is kept'
with open('test/fixtures/export/expected-woff2.json', 'w') as f:
    json.dump({'note': 'Written by scripts/make-woff2-fixture.py, which had fontTools unpack each one first.', 'sha256': out}, f, indent=1)
    f.write('\n')
print(json.dumps(out, indent=1), f'{overlaps} glyphs with OVERLAP_SIMPLE')
