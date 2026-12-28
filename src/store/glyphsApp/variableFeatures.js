// Glyphs' variable feature syntax -> feaLib's, as glyphsLib 6.17.2 converts it when it writes
// features.fea (builder/variable_features.py, VariableFeatureConverter, read 13 December 2026):
//
//   #ifndef VARIABLE ... #endif      static-only code, removed
//   #ifdef VARIABLE ... #endif       kept (feaLib reads both lines as comments)
//   condition 400 < wght < 700;      the rules after it in a feature block become a
//                                    `conditionset` and a `variation TAG NAME { ... } TAG;` block
//   10 (wght:900) 20                 a variable scalar, `(wght=400:10 wght=900:20)`
//   <10 0 5 0 (wght:900) 20 10 5 2>  a variable value record, one scalar per component
//   <anchor 100 200 (wght:900) ...>  a variable anchor
//
// Glyphs' coordinates are design coordinates; feaLib's are user coordinates, so each goes
// through the axis map. The conditional regions are overlaid (overlayFeatureVariations), most
// specific first, and a region inside another gets that region's rules too.
//
//   convertVariableFeatures(fea, axes) -> { fea, warnings }
//   axes: the designspace axes readGlyphs builds ({ tag, min, max, default, map: [[user, design]] | null })

import { piecewiseLinearMap } from './axes.js';
import { overlayFeatureVariations } from '../../export/featureVars.js';

const TAG = '[a-zA-Z0-9]{4}';
const NUM = '-?\\d+(?:\\.\\d+)?';
const AXIS_SPEC = `${TAG}\\s*:\\s*${NUM}`;
const SKIP = '\\#[^\\n]*|"[^"\\n]*"';
const VALUE_RECORD = '<\\s*((?:[^<>;]|<[^<>;]*>)*?)\\s*>';

const feaLibPos = new RegExp(`${TAG}\\s*=\\s*${NUM}\\s*:${NUM}`);
const tokenRe = () => new RegExp(`\\([\\s\\S]*?\\)|${NUM}`, 'g');
const conditionRe = () => /(?<![\w.])condition(?![\w.])\s*([^;]*);/g;
const ifndefRe = /[^\S\n]*#ifndef\s+VARIABLE[^\n]*\n(?:(?!#ifn?def)[\s\S])*?#endif[^\n]*\n?/g;
const ifndefStart = /#ifndef\s+VARIABLE/;
const hasVariable = new RegExp(`(?<![\\w.])condition(?![\\w.])|#ifn?def\\s+VARIABLE|\\(\\s*${TAG}\\s*:`);
const axisSpecRe = () => new RegExp(AXIS_SPEC, 'g');
const valueRecordKeyword = /\b(?:device|contourpoint|NULL)\b/;
const valueRecordRe = () => new RegExp(`${SKIP}|${VALUE_RECORD}`, 'g');
const scalarRe = () => new RegExp(`${SKIP}|${VALUE_RECORD}|${NUM}(?:\\s*\\(\\s*${AXIS_SPEC}(?:\\s*,?\\s*${AXIS_SPEC})*\\s*\\)\\s*${NUM})+`, 'g');
const axisRangeRe = new RegExp(`^(?:(${NUM})\\s*<\\s*)?(${TAG})(?:\\s*<\\s*(${NUM}))?$`);
const featureStartRe = () => new RegExp(`feature\\s+(${TAG})(\\s+useExtension)?\\s*\\{`, 'g');

/** A designspace axis as readGlyphs builds it. @typedef {{ tag: string, min: number, max: number, default: number, map: [number, number][] | null }} FeatureAxis */
/** An axis with the least and the greatest value of a condition, as feaLib reads them. @typedef {[tag: string, min: string, max: string]} Condition */
/** By axis, the least and the greatest value. @typedef {Record<string, [number, number]>} Box */

/** fontTools otRound. @param {number} v */
const otRound = (v) => Math.floor(v + 0.5);
/** A scalar value as feaLib wants it: an integer. @param {string | undefined} v */
const formatValue = (v) => String(otRound(Number(v)));

/**
 * fontTools floatToFixedToStr(v, 16) (misc/fixedTools.py and roundTools.nearestMultipleShortestRepr):
 * the shortest decimal that is the same 16.16 fixed value; a whole number prints as "38.0".
 * @param {number} v
 */
export function fixedToStr(v) {
  const factor = 1 / 65536;
  const value = otRound(otRound(v * 65536) * factor / factor) * factor;
  if (!value) return '0.0';
  const eps = 0.5 * factor, lo = value - eps, hi = value + eps;
  if (Math.trunc(lo) !== Math.trunc(hi)) return `${Math.round(value)}.0`;
  const a = lo.toFixed(8), b = hi.toFixed(8);
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return value.toFixed(i - a.indexOf('.'));
}

/** Comments and strings blanked to spaces, so braces in them do not count. @param {string} fea */
const blank = (fea) => fea.replace(new RegExp(SKIP, 'g'), (m) => ' '.repeat(m.length));

/** @param {string} fea */
function stripIfndef(fea) {
  fea = fea.replace(ifndefRe, '');
  // An unterminated #ifndef VARIABLE runs to the end of the enclosing feature code, as in Glyphs.
  let m;
  while ((m = ifndefStart.exec(fea))) {
    const masked = blank(fea);
    let end = fea.length, depth = 0;
    for (let i = m.index + m[0].length; i < fea.length; i++) {
      if (masked[i] === '{') depth++;
      else if (masked[i] === '}') { if (depth === 0) { end = i; break; } depth--; }
    }
    fea = fea.slice(0, m.index) + fea.slice(end);
  }
  return fea;
}

/** @param {string} masked @param {number} start */
function matchBlock(masked, start) {
  let depth = 1;
  for (let i = start; i < masked.length; i++) {
    if (masked[i] === '{') depth++;
    else if (masked[i] === '}' && --depth === 0) return i;
  }
  return null;
}

/** @param {Box} a @param {Box} b */
function boxWithin(a, b) {
  for (const axis of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const [aMin, aMax] = a[axis] ?? [-Infinity, Infinity], [bMin, bMax] = b[axis] ?? [-Infinity, Infinity];
    if (aMin < bMin || aMax > bMax) return false;
  }
  return true;
}

/** Python's str() of a number: 75 -> "75" for an int; the designspace axes here hold numbers, printed as fontTools would read them back. @param {number} v */
const num = (v) => String(v);

class Converter {
  /** @param {FeatureAxis[]} axes */
  constructor(axes) {
    this.axes = new Map(axes.map((a) => [a.tag, a]));
    this.defaultCoords = axes.map((a) => `${a.tag}=${a.default}`).join(',');
    /** The name of each set, by its conditions. @type {Map<string, string>} */
    this.conditionSets = new Map();
    /** @type {string[]} */
    this.warnings = [];
  }

  /** @param {string} tag */
  axis(tag) {
    const a = this.axes.get(tag);
    if (!a) throw new Error(`unknown axis '${tag}' in feature code, expected one of ${[...this.axes.keys()].sort().join(', ')}`);
    return a;
  }

  /** A design coordinate as a user coordinate, through the axis map. @param {string} tag @param {number} value */
  mapCoordinate(tag, value) {
    const map = this.axis(tag).map;
    if (map?.length) value = piecewiseLinearMap(value, Object.fromEntries(map.map(([u, d]) => [d, u])));
    return fixedToStr(value);
  }

  /** @param {string} fea */
  convert(fea) {
    if (!hasVariable.test(fea)) return fea;
    fea = stripIfndef(fea);
    fea = this.translateGpos(fea);
    fea = this.translateGsub(fea);
    if (conditionRe().test(blank(fea))) throw new Error('condition statements outside feature blocks are not supported');
    return fea;
  }

  // GPOS

  /** @param {string} spec */
  axisSpec(spec) {
    return (spec.replace(/^[() ]+|[() ]+$/g, '').match(axisSpecRe()) ?? []).map((part) => {
      const [axis, val] = part.split(':').map((s) => s.trim());
      return `${axis}=${this.mapCoordinate(axis, Number(val))}`;
    }).join(',');
  }

  /** @param {string} text */
  scalar(text) {
    const tokens = text.match(tokenRe()) ?? [];
    if (!tokens.length) return text;
    const entries = [`${this.defaultCoords}:${formatValue(tokens.shift())}`];
    for (let i = 0; i < tokens.length; i += 2) {
      if (!tokens[i].startsWith('(')) throw new Error(`invalid variable position value: '${text}'`);
      entries.push(`${this.axisSpec(tokens[i])}:${formatValue(tokens[i + 1])}`);
    }
    return `(${entries.join(' ')})`;
  }

  /** n: how many values each place has. @param {string[]} tokens @param {number} n @param {string} record @param {string} kind */
  variableScalars(tokens, n, record, kind) {
    if (tokens.length < 2 * n + 1 || (tokens.length - n) % (n + 1) !== 0) throw new Error(`invalid variable ${kind}: <${record}>`);
    const value = (/** @type {string} */ t) => { if (t.startsWith('(')) throw new Error(`invalid variable ${kind}: <${record}>`); return formatValue(t); };
    const defaults = tokens.slice(0, n).map(value);
    /** @type {[axes: string, values: string[]][]} */
    const masters = [];
    for (let i = n; i < tokens.length; i += n + 1) {
      if (!tokens[i].startsWith('(')) throw new Error(`invalid variable ${kind}: <${record}>`);
      const axes = this.axisSpec(tokens[i]);
      if (!axes) throw new Error(`invalid axis location ${tokens[i]} in ${kind}: <${record}>`);
      masters.push([axes, tokens.slice(i + 1, i + 1 + n).map(value)]);
    }
    return defaults.map((d, i) => (masters.every(([, vals]) => vals[i] === d) ? d
      : `(${[`${this.defaultCoords}:${d}`, ...masters.map(([axes, vals]) => `${axes}:${vals[i]}`)].join(' ')})`));
  }

  /** @param {string} whole @param {string} record */
  anchor(whole, record) {
    if (!record.includes('(') || record.includes('NULL') || record.includes('contourpoint') || feaLibPos.test(record)) return whole;
    const tokens = record.trim().slice('anchor'.length).match(tokenRe()) ?? [];
    return `<anchor ${this.variableScalars(tokens, 2, record, 'anchor').join(' ')}>`;
  }

  /** @param {string} whole @param {string} record */
  valueRecord(whole, record) {
    if (record.trim().startsWith('anchor')) return this.anchor(whole, record);
    if (!record.includes('(') || valueRecordKeyword.test(record) || feaLibPos.test(record)) return whole;
    const tokens = record.trim().match(tokenRe()) ?? [];
    return `<${this.variableScalars(tokens, 4, record, 'value record').join(' ')}>`;
  }

  /** @param {string} fea */
  translateGpos(fea) {
    fea = fea.replace(valueRecordRe(), (m, record) => ('#"'.includes(m[0]) ? m : this.valueRecord(m, record)));
    return fea.replace(scalarRe(), (m) => ('#"<'.includes(m[0]) ? m : this.scalar(m)));
  }

  // GSUB

  /** [[tag, min, max]] sorted by tag, or null for a bare `condition;`. @param {string} params @returns {Condition[] | null} */
  parseConditions(params) {
    if (!params.trim()) return null;
    /** @type {Map<string, [string, string]>} */
    const ranges = new Map();
    for (const raw of params.split(',')) {
      const part = raw.trim();
      const m = axisRangeRe.exec(part);
      if (!m || (m[1] == null && m[3] == null)) throw new Error(`invalid condition axis range: '${part}'`);
      const [, lo, tag, hi] = m;
      const axis = this.axis(tag);
      if (ranges.has(tag)) throw new Error(`condition for axis '${tag}' already specified`);
      ranges.set(tag, [lo != null ? this.mapCoordinate(tag, Number(lo)) : num(axis.min), hi != null ? this.mapCoordinate(tag, Number(hi)) : num(axis.max)]);
    }
    return [...ranges].map(([t, [lo, hi]]) => /** @type {Condition} */ ([t, lo, hi])).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  }

  /** Its name, and its definition the first time. @param {Condition[]} conditions @returns {[string, string | null]} */
  conditionSet(conditions) {
    const key = JSON.stringify(conditions);
    if (this.conditionSets.has(key)) return [/** @type {string} */ (this.conditionSets.get(key)), null];
    const name = `conditionset_${this.conditionSets.size + 1}`;
    this.conditionSets.set(key, name);
    return [name, `conditionset ${name} {\n    ${conditions.map((c) => c.join(' ')).join(';\n    ')};\n} ${name};\n`];
  }

  /** @param {string} body @param {string} masked @param {string} tag @param {string} useExtension */
  translateFeature(body, masked, tag, useExtension) {
    for (const m of masked.matchAll(conditionRe())) {
      const before = masked.slice(0, m.index);
      if ((before.match(/\{/g)?.length ?? 0) - (before.match(/\}/g)?.length ?? 0) > 0) {
        throw new Error(`condition statements inside lookup blocks are not supported in feature '${tag}': ${m[0].trim()}`);
      }
    }
    /** @type {[Condition[] | null, string][]} */
    const segments = [];
    let last = 0, conditions = /** @type {Condition[] | null} */ (null);
    for (const m of masked.matchAll(conditionRe())) {
      segments.push([conditions, body.slice(last, m.index)]);
      conditions = this.parseConditions(m[1]);
      last = m.index + m[0].length;
    }
    segments.push([conditions, body.slice(last)]);
    const base = [segments[0][1]], conditional = /** @type {[Condition[], string][]} */ ([]);
    for (const [conds, text] of segments.slice(1)) {
      if (conds == null) base.push(text);
      else if (text.trim()) {
        if (conds.every(([, lo, hi]) => Number(lo) <= Number(hi))) conditional.push([conds, text]);
        // An inverted range: Glyphs allows it, feaLib refuses it, and it never applies, so it is dropped.
        else this.warnings.push(`dropping rules in feature '${tag}': condition '${conds.map(([t, lo, hi]) => `${lo} < ${t} < ${hi}`).join(', ')}' can never match`);
      }
    }
    const parts = [`feature ${tag}${useExtension} {\n${base.join('').trim()}\n} ${tag};\n`];
    const overlaid = overlayFeatureVariations(conditional.map(([conds, text], i) => [[Object.fromEntries(conds.map(([t, lo, hi]) => [t, [Number(lo), Number(hi)]]))], { [i]: text }]));
    // The overlay skips single-point overlaps; keep a pinned region ahead of a broader one that holds it.
    /** @type {[Box, Record<string, string>[]][]} */
    const ordered = [];
    for (const item of overlaid) {
      let index = ordered.length;
      for (let i = 0; i < ordered.length; i++) if (boxWithin(item[0], ordered[i][0])) { index = i; break; }
      ordered.splice(index, 0, item);
    }
    for (const [box] of ordered) {
      const conds = Object.entries(box).map(([t, [lo, hi]]) => [t, num(lo), num(hi)]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      const [name, definition] = this.conditionSet(conds.map(([t, lo, hi]) => [t, pyFloat(lo), pyFloat(hi)]));
      if (definition) parts.push(`\n${definition}`);
      // The rules of a containing region apply here too, in source order, one block (one lookup) each.
      const merged = /** @type {Map<number, string>} */ (new Map());
      for (const [otherBox, values] of ordered) {
        if (otherBox === box || boxWithin(box, otherBox)) for (const d of values) for (const [k, v] of Object.entries(d)) merged.set(Number(k), v);
      }
      for (const [, text] of [...merged].sort((a, b) => a[0] - b[0])) parts.push(`\nvariation ${tag} ${name} {\n${text.trim()}\n} ${tag};\n`);
    }
    return parts.join('');
  }

  /** @param {string} fea */
  translateGsub(fea) {
    const masked = blank(fea);
    const out = [];
    let pos = 0;
    const re = featureStartRe();
    let m;
    while ((re.lastIndex = pos, m = re.exec(masked))) {
      const tag = m[1];
      const open = m.index + m[0].length;
      const close = matchBlock(masked, open);
      if (close == null) break;
      const tail = new RegExp(`^\\s*${tag}\\s*;`).exec(masked.slice(close + 1));
      const end = close + 1 + (tail ? tail[0].length : 0);
      const maskedBody = masked.slice(open, close);
      if (!tail || !conditionRe().test(maskedBody)) out.push(fea.slice(pos, end));
      else {
        out.push(fea.slice(pos, m.index));
        out.push(this.translateFeature(fea.slice(open, close), maskedBody, tag, m[2] ? ' useExtension' : ''));
      }
      pos = end;
    }
    out.push(fea.slice(pos));
    return out.join('');
  }
}

/** str(float(x)) in Python, for a condition bound that went through float(): 38 -> "38.0". @param {string} s */
function pyFloat(s) {
  const v = Number(s);
  return Number.isInteger(v) ? `${v}.0` : String(v);
}

/**
 * Glyphs' variable feature syntax in features.fea -> feaLib's.
 * @param {string} fea
 * @param {FeatureAxis[]} axes
 * @returns {{ fea: string, warnings: string[] }}
 */
export function convertVariableFeatures(fea, axes) {
  const c = new Converter(axes);
  return { fea: c.convert(fea), warnings: c.warnings };
}
