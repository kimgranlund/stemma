// What a restore does with a glyph whose copy in the checkpoint cannot be read (#872): the glyph stays as it is now and the
// others go back, where the font as the restore would leave it holds together around it. Where it does not, nothing goes back.
// Judged before anything is changed or saved (docs/design/stemma-project-folder.md, 27 December 2026).

import { designAxesOf } from '../core/designspace.js';
import { glyphNameOf } from '../core/ids.js';
import { firstNames, sameLoc } from '../core/intermediateList.js';
import { everyLayer, glyphNamed, newlyBrokenComponents } from '../core/model.js';
import { applyFields, fieldHash } from '../core/projectFields.js';
import { resolveSpacing } from '../core/spacing.js';
/** @import { Font, Glyph, Master } from '../core/types.js' */

/** The project fields a restore puts back. @typedef {Partial<Font> & { masters: Master[] }} Project */
/** The steps of a restore as far as they change the font: a glyph by name, null where it goes. @typedef {{ glyphs: Record<string, Glyph | null>, order: string[], project: Project | null }} Restore */
/** A fault: keyed by id, since a restore can rename glyphs. @typedef {Map<string, string>} Faults */

const FIELDS = /** @type {const} */ (['familyName', 'defaultMaster', 'designspace', 'derivedStyles', 'system']);

/** The font as restoreProject and restoreGlyphs would leave it (src/ops), for judging it only. @param {Font} font @param {Restore} restore @returns {Font} */
export function fontAfter(font, { glyphs, order, project }) {
  const all = { ...font.glyphs };
  for (const [name, g] of Object.entries(glyphs)) if (g) all[name] = g; else delete all[name];
  const names = [...new Set([...order.filter((n) => Object.hasOwn(all, n)), ...Object.keys(all)])];
  const fields = Object.fromEntries(FIELDS.filter((k) => project && k in project).map((k) => [k, /** @type {Record<string, unknown>} */ (project)[k] ?? undefined]));
  return { ...applyFields(project ? { ...font, masters: project.masters } : font, fields), glyphs: Object.fromEntries(names.map((n) => [n, all[n]])) };
}

const idOf = (/** @type {Font} */ font, /** @type {string} */ name) => glyphNamed(font, name)?.id ?? name;

/** Component values on an axis that their part does not have, where the host or the part is one of ids. @param {Font} font @param {Set<string>} ids @param {string} then the checkpoint's name @returns {Faults} */
function strayValues(font, ids, then) {
  /** @type {Faults} */
  const out = new Map();
  for (const host of Object.values(font.glyphs)) for (const [target, layer] of everyLayer(host)) for (const c of layer.components ?? []) {
    const base = c.values && glyphNamed(font, c.base);
    if (!base || !(ids.has(idOf(font, host.name)) || ids.has(idOf(font, base.name)))) continue;
    for (const axis of Object.keys(c.values ?? {})) if (!base.axes?.some((a) => a.name === axis)) out.set([idOf(font, host.name), target, c.id, axis].join('|'), `${host.name} would place ${base.name} with a value for ${axis}, an axis that ${base.name} does not have with the rest of ${then}`);
  }
  return out;
}

/**
 * Spacing links that lead nowhere: those of the glyphs in ids, and those of others that run through one of these. One that only fails
 * since its own glyph draws nothing is the checkpoint's own. @param {Font} font @param {Set<string>} ids @param {Font} [was] the font of now @returns {Faults}
 */
function deadLinks(font, ids, was = font) {
  // A source that goes is named as it is called now, not by its id.
  const reason = (/** @type {string} */ said) => said.replace(/ \(([^()]+)\) no longer exists/, (_all, id) => `, ${Object.values(was.glyphs).find((g) => g.id === id)?.name ?? id}, no longer exists`);
  /** @type {Faults} */
  const out = new Map();
  for (const m of font.masters) for (const f of resolveSpacing(font, m.id).fields) {
    if (f.status !== 'unresolved') continue;
    const mine = (/** @type {string} */ name) => ids.has(idOf(font, name)), through = f.target === null && f.chain.some((field) => mine(field.slice(0, field.lastIndexOf('/'))));
    if (mine(f.glyph) || through) out.set([idOf(font, f.glyph), m.id, f.side].join('|'), `the ${f.side} spacing link of ${f.glyph} would not work in ${m.name} (${reason(f.reason ?? '')})`);
  }
  return out;
}

/**
 * What a glyph that stays draws from another glyph, where that would be a different one or gone: a component names its base, and a
 * name can be another glyph's after the restore; a corner or head component has its glyph's id, or its name in an older font.
 * @param {Font} font @param {Font} after @param {string} name @param {string} then the checkpoint's name @returns {string | null}
 */
function drawnFromOthers(font, after, name, then) {
  for (const [, layer] of everyLayer(font.glyphs[name])) {
    for (const { base } of layer.components ?? []) {
      const [a, b] = [font, after].map((f) => glyphNamed(f, base));
      if (a && b && a.id !== b.id) return `${name} places ${base}, and ${base} is another glyph in ${then}`;
    }
    for (const t of layer.treatments ?? []) {
      const source = /** @type {{ source?: string } | undefined} */ (t.params)?.source;
      const [a, b] = [font, after].map((f) => glyphNamed(f, glyphNameOf(f, source) ?? source));
      if (a && a.id !== b?.id) return `${name} has a corner or head drawn from ${a.name}, which is ${b ? 'another glyph' : 'not'} in ${then}`;
    }
  }
  return null;
}

/**
 * What is wrong with the rule of contextual alternates that a glyph in ids has a part in, by id. Only one with an alternate of its own
 * can: the other glyphs' go back together. @param {Font} font @param {Set<string>} ids @param {Font} was the font of now @returns {Faults}
 */
function ruleFaults(font, ids, was) {
  const rows = Object.values(font.glyphs).flatMap((g) => (g.alternates?.calt ? [{ g, id: g.id ?? g.name, to: g.alternates.calt.glyph, mode: g.alternates.calt.mode }] : []));
  /** @type {Faults} */
  const out = new Map();
  for (const mine of rows.filter((r) => ids.has(r.id))) {
    const add = (/** @type {string} */ what, /** @type {string} */ why) => out.set(`${mine.id}|${what}`, `the rule of contextual alternates would not work (${why})`), n = mine.g.name;
    const alternate = glyphNameOf(font, mine.to);
    if (!alternate) add('gone', `${n}'s alternate, ${glyphNameOf(was, mine.to) ?? mine.to}, would not be in the font`);
    for (const r of rows) {
      if (r === mine) continue;
      if (r.id === mine.to || r.to === mine.id) { const it = r.id === mine.to ? r.g.name : n; add(`both|${r.id}`, `${it} would have an alternate and be one`); }
      if (r.to === mine.to) add(`shared|${r.id}`, `${n} and ${r.g.name} would have one alternate`);
      if (r.mode !== mine.mode) add('mode', `${n} and ${r.g.name} would have different modes`);
    }
  }
  return out;
}

/**
 * Why a glyph whose copy cannot be read may not stay as it is while the rest goes back; null where all of them may.
 * @param {Font} font @param {Font} after what fontAfter gives for this restore @param {Restore} restore without these glyphs @param {{ id: string, name: string }[]} unread by the checkpoint's names
 * @param {{ checkpoint: string, sameMasters: boolean }} at
 * @returns {string | null}
 */
export function whyNotKept(font, after, restore, unread, { checkpoint, sameMasters }) {
  const ids = new Set(unread.map((u) => u.id));
  const [listed, then] = [font, after].map((f) => new Map((f.designspace?.intermediates ?? []).map((/** @type {{ id: string, name?: string, master: string, location: Record<string, number> }} */ im) => [im.id, im])));
  for (const { id, name } of unread) {
    const now = Object.values(font.glyphs).find((g) => g.id === id);
    if (!now) return `${name} is not in the font now`;
    if (now.name !== name) return `${name} is called ${now.name} now`;
    if (Object.hasOwn(restore.glyphs, name)) return `another glyph of ${checkpoint} takes the name ${name}`; // only in a record edited by hand
    if (!sameMasters) return `the font has other masters now than ${checkpoint}`;
    for (const iid of Object.keys(now.intermediates ?? {})) {
      const a = listed.get(iid), b = then.get(iid), same = a && b && a.master === b.master && [font, after].every((f) => sameLoc(designAxesOf(f), a.location, b.location));
      if (!same) return `the intermediate layer ${a?.name ?? iid} of ${name} ${b ? 'is at another place' : 'is not listed'} in ${checkpoint}`;
    }
  }
  const changes = Object.fromEntries(Object.entries(restore.glyphs).map(([name, g]) => [name, g ?? undefined]));
  const broken = newlyBrokenComponents(font, changes).find((b) => ids.has(idOf(after, b.host)) || ids.has(idOf(after, b.base)));
  if (broken) return broken.reason === 'cycle' ? `${broken.host} would place ${broken.base} in a loop` : `${broken.host} places ${broken.base}, which is not in ${checkpoint}`;
  for (const { name } of unread) { const other = drawnFromOthers(font, after, name, checkpoint); if (other) return other; }
  for (const faults of [(/** @type {Font} */ f) => strayValues(f, ids, checkpoint), (/** @type {Font} */ f) => deadLinks(f, ids, font), (/** @type {Font} */ f) => ruleFaults(f, ids, font)]) {
    const before = faults(font);
    for (const [key, say] of faults(after)) if (!before.has(key)) return say;
  }
  return null;
}

/** What of the masters differs that a glyph is drawn for, in words; the order of its keys is no difference. @param {Font} font @param {Project | null} project */
function mastersDiffer(font, project) {
  const differ = (/** @type {('metrics' | 'zones' | 'location' | 'kerning' | 'groups')[]} */ keys) => project?.masters.some((m) => { const now = font.masters.find((x) => x.id === m.id); return keys.some((k) => fieldHash(m[k] ?? {}) !== fieldHash(now?.[k] ?? {})); });
  const axes = project && fieldHash(project.designspace?.axes ?? []) !== fieldHash(font.designspace?.axes ?? []);
  return [differ(['metrics', 'zones']) && 'the line metrics', axes && 'the axes', differ(['location']) && 'the places of the masters', differ(['kerning', 'groups']) && 'the kerning'].filter((x) => typeof x === 'string');
}

/**
 * What a restore that keeps glyphs says of them, first of its notes. True before an accept and after it.
 * @param {Font} font @param {Project | null} project @param {{ name: string, why: string[] }[]} unread @param {string} checkpoint @param {string} safety the name of the checkpoint made first
 */
export function keptNote(font, project, unread, checkpoint, safety) {
  const one = unread.length === 1, names = firstNames(unread.map((u) => u.name)), back = mastersDiffer(font, project);
  return `${names} ${one ? 'stays as it is' : 'stay as they are'} now: ${one ? 'its copy' : 'their copies'} in ${checkpoint} cannot be read (${whyText(unread)}).${back.length ? ` ${names} ${one ? 'was' : 'were'} drawn for ${firstNames(back)} of now, and ${checkpoint} has other ones.` : ''} Undo takes the whole restore back once it is in the font, and the checkpoint ${safety} holds the font as it was when the restore was made.`;
}

/** The faults of the first glyphs, and how many more there are. @param {{ name: string, why: string[] }[]} unread */
export function whyText(unread) {
  const each = unread.flatMap((u) => u.why.map((why) => `${u.name} in ${why}`));
  return `${each.slice(0, 3).join('; ')}${each.length > 3 ? `; and ${each.length - 3} more` : ''}`;
}
