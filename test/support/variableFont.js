// Readers of a variable font for the tests, of their own and through the vendored opentype.js: its outlines, advances, kerning and
// metrics at a location, and the comparison with what fontmake's font has there (expected-variable.json).

import assert from 'node:assert/strict';
import { readSfnt } from '../../src/export/sfnt.js';
import { cubicSignedArea, cubicBBox } from '../../src/core/geometry.js';
import * as opentype from '../../src/vendor/opentype/opentype.min.mjs';
import { axisMap, withAxisMap } from '../../src/core/designspace.js';

export const P = (x, y) => ({ x, y });

/** A glyph's outline as cubics (lines and quadratics raised exactly), from opentype.js path commands in font units. */
function cubicsOf(commands) {
  const out = [];
  let cur = null, start = null;
  const line = (a, b) => [a, P(a.x + (b.x - a.x) / 3, a.y + (b.y - a.y) / 3), P(a.x + (2 * (b.x - a.x)) / 3, a.y + (2 * (b.y - a.y)) / 3), b];
  for (const c of commands) {
    if (c.type === 'M') { cur = start = P(c.x, c.y); }
    else if (c.type === 'L') { out.push(line(cur, P(c.x, c.y))); cur = P(c.x, c.y); }
    else if (c.type === 'C') { out.push([cur, P(c.x1, c.y1), P(c.x2, c.y2), P(c.x, c.y)]); cur = P(c.x, c.y); }
    else if (c.type === 'Q') { const e = P(c.x, c.y), q = P(c.x1, c.y1); out.push([cur, P(cur.x + (2 / 3) * (q.x - cur.x), cur.y + (2 / 3) * (q.y - cur.y)), P(e.x + (2 / 3) * (q.x - e.x), e.y + (2 / 3) * (q.y - e.y)), e]); cur = e; }
    else if (c.type === 'Z') { if (cur && (cur.x !== start.x || cur.y !== start.y)) out.push(line(cur, start)); cur = start; }
  }
  return out;
}

// ---------------------------------------------------------------- a small reader for what opentype.js does not vary

export const u16 = (b, o) => (b[o] << 8) | b[o + 1];
export const i16 = (b, o) => { const v = u16(b, o); return v & 0x8000 ? v - 0x10000 : v; };
export const u32 = (b, o) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
export const f2 = (b, o) => i16(b, o) / 16384;
export const tagAt = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

export function readFvar(b) {
  const axisCount = u16(b, 8), instanceCount = u16(b, 12), instanceSize = u16(b, 14);
  const axes = [];
  for (let i = 0; i < axisCount; i++) {
    const o = 16 + i * 20;
    axes.push({ tag: tagAt(b, o), min: u32(b, o + 4) / 65536, default: u32(b, o + 8) / 65536, max: u32(b, o + 12) / 65536, nameID: u16(b, o + 18) });
  }
  const instances = [];
  for (let i = 0; i < instanceCount; i++) {
    const o = 16 + axisCount * 20 + i * instanceSize;
    instances.push({ nameID: u16(b, o), coords: Object.fromEntries(axes.map((a, k) => [a.tag, u32(b, o + 4 + k * 4) / 65536])) });
  }
  return { axes, instances };
}

export function readAvar(b, axes) {
  const out = {};
  let o = 8;
  for (const a of axes) {
    const n = u16(b, o); o += 2;
    out[a.tag] = [];
    for (let i = 0; i < n; i++, o += 4) out[a.tag].push([f2(b, o), f2(b, o + 2)]);
  }
  return out;
}

/** User location -> normalized, through fvar and avar. */
export function normalize(loc, fvar, avar) {
  return fvar.axes.map((a) => {
    const v = Math.max(a.min, Math.min(a.max, loc[a.tag] ?? a.default));
    let n = v < a.default ? (v - a.default) / (a.default - a.min) : v > a.default ? (v - a.default) / (a.max - a.default) : 0;
    const seg = avar?.[a.tag];
    if (seg) {
      for (let i = 1; i < seg.length; i++) {
        const [x0, y0] = seg[i - 1], [x1, y1] = seg[i];
        if (n <= x1) { n = y0 + ((n - x0) / (x1 - x0)) * (y1 - y0); break; }
      }
    }
    return Math.round(n * 16384) / 16384;
  });
}

/** An item variation store at offset o: (outer, inner, coords) -> the delta at those coordinates. */
function varStore(b, o) {
  const rl = o + u32(b, o + 2), dataCount = u16(b, o + 6);
  const axisCount = u16(b, rl), regionCount = u16(b, rl + 2);
  const regions = [];
  for (let r = 0; r < regionCount; r++) {
    regions.push(Array.from({ length: axisCount }, (_, a) => { const p = rl + 4 + (r * axisCount + a) * 6; return [f2(b, p), f2(b, p + 2), f2(b, p + 4)]; }));
  }
  const scalar = (reg, coords) => reg.reduce((s, [lo, peak, hi], a) => {
    const v = coords[a];
    if (peak === 0 || v === peak) return s;
    if (v <= lo || v >= hi) return 0;
    return s * (v < peak ? (v - lo) / (peak - lo) : (hi - v) / (hi - peak));
  }, 1);
  const data = Array.from({ length: dataCount }, (_, k) => o + u32(b, o + 8 + k * 4));
  return (outer, inner, coords) => {
    const d = data[outer];
    const words = u16(b, d + 2), n = u16(b, d + 4);
    const idx = Array.from({ length: n }, (_, i) => u16(b, d + 6 + i * 2));
    let p = d + 6 + n * 2 + inner * (words * 2 + (n - words));
    let total = 0;
    idx.forEach((r, i) => {
      const delta = i < words ? i16(b, p) : ((b[p] << 24) >> 24);
      p += i < words ? 2 : 1;
      total += delta * scalar(regions[r], coords);
    });
    return total;
  };
}

/** Kerning at normalized coords: PairPos format 1 x advances plus their VariationIndex deltas. */
function kerningAt(tables, order, coords) {
  const gpos = tables.get('GPOS'), gdef = tables.get('GDEF');
  if (!gpos) return {};
  const store = gdef && u16(gdef, 2) >= 3 && u32(gdef, 14) ? varStore(gdef, u32(gdef, 14)) : null;
  const out = {};
  const ll = u16(gpos, 8);
  for (let l = 0; l < u16(gpos, ll); l++) {
    const lk = ll + u16(gpos, ll + 2 + l * 2);
    const type = u16(gpos, lk);
    for (let s = 0; s < u16(gpos, lk + 4); s++) {
      let st = lk + u16(gpos, lk + 6 + s * 2);
      if (type === 9) st += u32(gpos, st + 4);
      assert.equal(u16(gpos, st), 1, 'PairPos format 1');
      const cov = st + u16(gpos, st + 2), vf1 = u16(gpos, st + 4);
      const firsts = Array.from({ length: u16(gpos, cov + 2) }, (_, i) => u16(gpos, cov + 4 + i * 2));
      firsts.forEach((g1, i) => {
        const ps = st + u16(gpos, st + 10 + i * 2);
        const rec = 2 + 2 + (vf1 & 0x40 ? 2 : 0);
        for (let r = 0; r < u16(gpos, ps); r++) {
          const at = ps + 2 + r * rec;
          let v = i16(gpos, at + 2);
          if (vf1 & 0x40) {
            const dev = u16(gpos, at + 4);
            if (dev) {
              const d = ps + dev; // from the start of the PairSet
              assert.equal(u16(gpos, d + 4), 0x8000, 'a VariationIndex table');
              v += store(u16(gpos, d), u16(gpos, d + 2), coords);
            }
          }
          v = Math.floor(v + 0.5);
          if (v) out[`${order[g1]} ${order[u16(gpos, at)]}`] = v;
        }
      });
    }
  }
  return out;
}

/** MVAR value deltas by tag at normalized coords. */
function mvarAt(tables, coords) {
  const b = tables.get('MVAR');
  if (!b) return {};
  const store = varStore(b, u16(b, 10));
  const out = {};
  for (let i = 0; i < u16(b, 8); i++) {
    const o = 12 + i * u16(b, 6);
    out[tagAt(b, o)] = store(u16(b, o + 4), u16(b, o + 6), coords);
  }
  return out;
}

export function parse(bytes) {
  return opentype.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

/** The area and bounds of an outline of cubics. */
export function extentOf(cubics) {
  let area = 0, b = null;
  for (const c of cubics) {
    area += cubicSignedArea(c);
    const bb = cubicBBox(c);
    b = b ? { xMin: Math.min(b.xMin, bb.xMin), yMin: Math.min(b.yMin, bb.yMin), xMax: Math.max(b.xMax, bb.xMax), yMax: Math.max(b.yMax, bb.yMax) } : bb;
  }
  return { area, bounds: b && [b.xMin, b.yMin, b.xMax, b.yMax] };
}

/** What our font gives at one user location, in expected-variable.json's shape. */
export function describeAt(bytes, loc) {
  const f = parse(bytes);
  const { tables } = readSfnt(bytes);
  const fvar = readFvar(tables.get('fvar'));
  const avar = tables.has('avar') ? readAvar(tables.get('avar'), fvar.axes) : null;
  const coords = normalize(loc, fvar, avar);
  const order = [], glyphs = {};
  // Advances through HVAR (implicit mapping: outer 0, inner glyph id), rounded as fontTools rounds;
  // opentype.js's own varied advance can land a unit lower on a half.
  const hvar = tables.get('HVAR');
  const advStore = varStore(hvar, u32(hvar, 4));
  // opentype.js gives a CFF2 glyph's default outline at the first location asked for after a parse, unless its path was read before.
  for (let i = 0; i < f.glyphs.length; i++) f.glyphs.get(i).path;
  for (let i = 0; i < f.glyphs.length; i++) {
    const g = f.glyphs.get(i);
    const advance = Math.floor(g.advanceWidth + advStore(0, i, coords) + 0.5); // before getTransform, which sets advanceWidth
    const t = f.variation.getTransform(g, loc);
    order.push(g.name);
    assert.ok(Math.abs(advance - t.advanceWidth) <= 1, `${JSON.stringify(loc)} ${g.name}: opentype.js varies the advance to ${t.advanceWidth}, HVAR to ${advance}`);
    glyphs[g.name] = { advance, ...extentOf(cubicsOf(t.path.commands)) };
  }
  const mv = mvarAt(tables, coords);
  const r = (v) => Math.floor(v + 0.5);
  const metrics = {
    strikeoutSize: r(f.tables.os2.yStrikeoutSize + (mv.strs ?? 0)), underlineThickness: r(f.tables.post.underlineThickness + (mv.unds ?? 0)),
    xHeight: r(f.tables.os2.sxHeight + (mv.xhgt ?? 0)), hheaAscender: r(f.tables.hhea.ascender + (mv.hasc ?? 0)),
  };
  return { order, glyphs, kerning: kerningAt(tables, order, coords), metrics, fvar, avar, tables };
}

/** The masters without an O in each case of the fixture's static fonts (scripts/make-variable-fixture.py). @type {Record<string, RegExp>} */
export const SHORT = { heavy: /^Black/, corner: /^BlackCondensed$/, narrow: /Condensed$/ };

/** The fixture with Weight going on to 1000, past its last masters, and no O in those of a case: what fontmake built for `ends` and `instances`. @param {any} font @param {string} [which] */
export function endsShort(font, which = 'heavy') {
  const f = structuredClone(font), weight = f.designspace.axes.find((/** @type {any} */ a) => a.tag === 'wght');
  for (const m of f.masters) if (SHORT[which].test(m.name)) delete f.glyphs.O.layers[m.id];
  Object.assign(weight, { maximum: 1000, inner: withAxisMap(weight.inner, [...axisMap(weight), [1000, 240]]) });
  return f;
}

/** Fails where a font differs from what fontmake's has at a location. `outlines` gives a glyph's cubics there from another reader than opentype.js. */
export function compareAt(bytes, want, { outlines = null, bounds = 1.01, area = 0.005 } = {}) {
  const got = describeAt(bytes, want.location);
  if (outlines) for (const [name, g] of Object.entries(got.glyphs)) Object.assign(g, extentOf(outlines(name)));
  const where = JSON.stringify(want.location);
  assert.deepEqual(Object.keys(got.glyphs), Object.keys(want.glyphs).sort((a, b) => got.order.indexOf(a) - got.order.indexOf(b)), `${where}: glyphs`);
  for (const [name, w] of Object.entries(want.glyphs)) {
    const g = got.glyphs[name];
    assert.equal(g.advance, w.advance, `${where} ${name}: advance`);
    assert.equal(!!g.bounds, !!w.bounds, `${where} ${name}: has an outline`);
    if (!w.bounds) continue;
    // Both fonts round each master's points, then their deltas; a point can land a unit apart.
    g.bounds.forEach((v, i) => assert.ok(Math.abs(v - w.bounds[i]) <= bounds, `${where} ${name}: bounds ${g.bounds} vs ${w.bounds}`));
    // fontmake keeps a mirrored component as a composite, whose area runs the other way.
    assert.ok(Math.abs(Math.abs(g.area) - Math.abs(w.area)) <= Math.max(area * 600, Math.abs(w.area) * area), `${where} ${name}: area ${g.area} vs ${w.area}`);
  }
  assert.deepEqual(got.kerning, want.kerning, `${where}: kerning`);
  assert.deepEqual(got.metrics, want.metrics, `${where}: metrics`);
}
