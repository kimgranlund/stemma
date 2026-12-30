// A master's id as the font has it. The id is a key of every glyph's layers, so a word that every JavaScript object has
// (constructor, toString) would be found where a glyph lacks the layer (#1277). Versions to 0.4.1 gave such ids, and a UFO
// can hold one. Each reader of a file that names a master by its id asks here, so all of them come to the same id: a save
// writes the new one in the UFO, and what was written before it (checkpoints, proposals, originals/) keeps the old.

/** Whether every object has a property of this name. @param {unknown} id @returns {id is string} */
export const isSharedId = (id) => typeof id === 'string' && id in Object.prototype;

/** The id the font has for one that a file holds. Two stars: one is what a second master with the same id gets. @param {string} id */
export const ownMasterId = (id) => (isSharedId(id) ? `${id}**` : id);
/** @typedef {(id: string) => string} OwnId */

/**
 * The rule for a font with these ids, as its files or a checkpoint hold them. Where another master has the id with two stars, which only
 * files copied by hand give, it ends in **2. That end is given for nothing else, so the ids tell it also after a save. Two histories can
 * leave the same ids, so an older file can still name a master the font lacks: a table keeps such a key, and lostMasters says so.
 * @param {readonly unknown[]} ids @returns {OwnId}
 */
export const ownIdAmong = (ids) => (id) => {
  const own = ownMasterId(id);
  return own !== id && (ids.includes(`${own}2`) || (ids.includes(id) && ids.includes(own))) ? `${own}2` : own;
};

/** The rule for a checkpoint: by its own ids where they hold both, else by the font's. @param {readonly string[]} held @param {readonly string[]} now @returns {OwnId} */
export const ownIdIn = (held, now) => (id) => { const own = ownIdAmong(held)(id); return own === ownMasterId(id) ? ownIdAmong(now)(id) : own; };

/** Whether a file's id is written as the other now: a second master with the same id has a star more. @param {string} was @param {string} now */
export const isOwnFor = (was, now) => isSharedId(was) && now.startsWith(was) && /^\*\*2?\**$/.test(now.slice(was.length));

/** @typedef {import('./openingReport.js').OpeningProblem} OpeningProblem */
/** A layer in a master, by its id. @typedef {{ master?: unknown }} SubLayer */
/** @typedef {{ masters: Record<string, unknown>, intermediates?: Record<string, SubLayer>, smartLayers?: Record<string, unknown> }} GlyphRecord */
/** What of a checkpoint names a master. @typedef {{ name: string, masters: string[], defaultMaster?: unknown, glyphs: Record<string, GlyphRecord> }} NamesMasters */
/** What of its project fields does. @typedef {{ masters: { id: string }[], defaultMaster?: unknown, designspace?: { instances?: { linkedMaster?: unknown }[], intermediates?: SubLayer[] } | null, system?: unknown }} ProjectFields */
/** What of a saved proposal does. @typedef {{ master?: unknown, base?: Record<string, object>, steps?: unknown, on?: { glyphs?: Record<string, { layers?: object, smartLayers?: object }>, masters?: { id?: unknown }[], kerning?: { id?: unknown }[] } }} HeldProposal */

/** @param {unknown} v @returns {v is object} */
const isTable = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** @param {unknown} v @param {OwnId} own */
const ownIfText = (v, own) => (typeof v === 'string' ? own(v) : v);
/** A table by master id. An entry under the new id already is the later one, so the old key stays beside it. @template V @param {Record<string, V>} table @param {OwnId} own */
const byOwnId = (table, own) => Object.fromEntries(Object.entries(table).map(([id, v]) => [own(id) !== id && Object.hasOwn(table, own(id)) ? id : own(id), v]));

/** The links of a designspace's instances: instance id -> master id. @template T @param {T} links @param {OwnId} own */
export const ownLinks = (links, own) => (isTable(links) ? Object.fromEntries(Object.entries(links).map(([id, m]) => [id, ownIfText(m, own)])) : links);

/** The system spec, whose values are by master. @template T @param {T} system @param {OwnId} own @returns {T} */
export const ownSystem = (system, own) => (isTable(system) && 'masters' in system && isTable(system.masters) ? { ...system, masters: byOwnId({ ...system.masters }, own) } : system);

/** A drawn glyph's record (src/core/skeleton.js), whose values and hashes are by master. @template T @param {T} rec @param {OwnId} own @returns {T} */
export function ownRecord(rec, own) {
  if (!isTable(rec)) return rec;
  const { values, drawn, copied } = /** @type {Record<string, unknown>} */ (rec);
  return { ...rec, ...(isTable(values) ? { values: byOwnId({ ...values }, own) } : {}), ...(isTable(drawn) ? { drawn: byOwnId({ ...drawn }, own) } : {}), ...(Array.isArray(copied) ? { copied: copied.map((id) => ownIfText(id, own)) } : {}) };
}
/** The fields of a glyph, of which that record names masters. @template {object} T @param {T} fields @param {OwnId} own @returns {T} */
export const fieldsWithOwnIds = (fields, own) => ('skeleton' in fields ? { ...fields, skeleton: ownRecord(fields.skeleton, own) } : fields);
/** The record as a checkpoint with these ids holds it, to compare with its hash. @template T @param {T} rec @param {readonly string[]} held @param {OwnId} own @returns {T} */
export const recordAsBefore = (rec, held, own) => ownRecord(rec, (id) => held.find((was) => own(was) === id) ?? id);

/** The rule for what names a master of a font: an id stays as it is where the new one is no master's. @param {OwnId} own @param {readonly string[]} ids @returns {OwnId} */
export const ownIdOf = (own, ids) => (id) => (ids.includes(own(id)) ? own(id) : id);

/** Whether an id is such a word, or one made from it, that no master has. @param {string} id @param {readonly string[]} ids */
const isLost = (id, ids) => !ids.includes(id) && isSharedId(id.replace(/\*\*2?\**$/, ''));

/**
 * The problem of what a project keeps for a master with such an id that the font lacks, which an older file beside newer ones leaves (#1277).
 * @param {{ defaultMaster: string, masters: { id: string, name: string }[], glyphs: Record<string, { name: string, skeleton?: unknown }>, settings?: { font?: { system?: unknown } } }} font as it was read
 * @param {unknown} links the links its designspace has @param {string} designspace its path @returns {OpeningProblem[]}
 */
export function lostMasters(font, links, designspace) {
  const ids = font.masters.map((m) => m.id), system = font.settings?.font?.system;
  const lost = (/** @type {unknown} */ table) => (isTable(table) ? Object.keys(table).filter((id) => isLost(id, ids)) : []);
  /** @type {import('../core/problemIds.js').ProblemPlace[]} */
  const places = lost(isTable(system) && 'masters' in system ? system.masters : null).map((id) => ({ kind: 'left-out', file: 'settings/font.json', at: ['system', 'masters', id] }));
  const inSpec = places.length > 0, letters = [];
  for (const g of Object.values(font.glyphs)) {
    const { values, drawn, copied } = /** @type {Record<string, unknown>} */ (isTable(g.skeleton) ? g.skeleton : {});
    const gone = new Set([...lost(values), ...lost(drawn), ...(Array.isArray(copied) ? copied.filter((id) => typeof id === 'string' && isLost(id, ids)) : [])]);
    if (gone.size) letters.push(g.name);
    for (const id of gone) places.push({ kind: 'left-out', file: '', at: ['lib', 'com.stemma.skeleton', id], glyph: g.name, master: font.defaultMaster });
  }
  const unlinked = isTable(links) ? Object.entries(links).filter(([, id]) => typeof id === 'string' && isLost(id, ids)) : [];
  for (const [inst, id] of unlinked) places.push({ kind: 'left-out', file: designspace, at: ['lib', 'com.stemma.designspace', 'links', inst], was: id });
  if (!places.length) return [];
  const what = [...(inSpec ? ['stem values of the system spec'] : []), ...(letters.length ? [`the record of ${letters.length > 3 ? `${letters.length} drawn letters` : `the drawn ${letters.join(', ')}`}`] : []), ...(unlinked.length ? [`the link of ${unlinked.length === 1 ? 'an instance' : `${unlinked.length} instances`}`] : [])];
  const maybe = font.masters.filter((m) => isSharedId(m.id.replace(/\*\*2?\**$/, ''))).map((m) => m.name);
  return [{
    problem: `The files keep something for a master whose id no master has now: ${what.join(', ')}. Files from before and after a save stand beside each other${maybe.length ? `, and it may be meant for ${maybe.join(' or ')}` : ''}`,
    fix: 'Put back files that were saved together and open the font again, or set the values, draw the letters and link the instances again.' + (inSpec ? ` This is said at each open until ${places.filter((p) => p.file === 'settings/font.json').map((p) => p.at.join('.')).join(' and ')} is taken out of settings/font.json.` : ''), places,
  }];
}

/** A checkpoint with the ids the font has. @template {NamesMasters} T @param {T} checkpoint @param {OwnId} own @returns {T} */
export function checkpointWithOwnIds(checkpoint, own) {
  if (![...checkpoint.masters, checkpoint.defaultMaster].some(isSharedId)) return checkpoint;
  const masters = checkpoint.masters.map(own);
  if (new Set(masters).size < masters.length) throw new Error(`restore: ${checkpoint.name} has two masters whose ids cannot be told apart (${checkpoint.masters.filter((id, i) => masters.indexOf(masters[i]) !== masters.lastIndexOf(masters[i])).join(', ')}), so none of it was put back. Restore another checkpoint`);
  const glyphs = Object.fromEntries(Object.entries(checkpoint.glyphs).map(([id, rec]) => [id, {
    ...rec, masters: byOwnId(rec.masters, own),
    ...(isTable(rec.smartLayers) ? { smartLayers: byOwnId(rec.smartLayers, own) } : {}),
    ...(isTable(rec.intermediates) ? { intermediates: Object.fromEntries(Object.entries(rec.intermediates).map(([iid, x]) => [iid, isTable(x) ? { ...x, master: ownIfText(x.master, own) } : x])) } : {}),
  }]));
  return { ...checkpoint, masters, defaultMaster: ownIfText(checkpoint.defaultMaster, own), glyphs };
}

/** The project fields of a checkpoint with the ids the font has. No derived italic is among them: none could be made for such a master. @template {ProjectFields} T @param {T} project @param {OwnId} own @returns {T} */
export function projectWithOwnIds(project, own) {
  if (!project.masters.some((m) => isSharedId(m?.id))) return project;
  const { designspace: space } = project;
  return {
    ...project, masters: project.masters.map((m) => ({ ...m, id: own(m.id) })), defaultMaster: ownIfText(project.defaultMaster, own),
    ...(project.system ? { system: ownSystem(project.system, own) } : {}),
    ...(space ? { designspace: {
      ...space,
      ...(space.instances ? { instances: space.instances.map((i) => (i.linkedMaster === undefined ? i : { ...i, linkedMaster: ownIfText(i.linkedMaster, own) })) } : {}),
      ...(space.intermediates ? { intermediates: space.intermediates.map((im) => ({ ...im, master: ownIfText(im.master, own) })) } : {}),
    } } : {}),
  };
}

/**
 * The master id in a saved proposal that the font has another one for, or undefined. The hashes of the layers it changes and
 * the font it was made on are kept by master, and a hash under an id the font lacks is passed over, not found changed.
 * @param {HeldProposal} rec @returns {string | undefined}
 */
export function sharedIdInProposal({ base, on, master, steps }) {
  return [
    typeof master === 'string' ? master.split('~')[0] : undefined,
    ...Object.values(base ?? {}).flatMap((x) => Object.keys(x ?? {})),
    ...Object.values(on?.glyphs ?? {}).flatMap((g) => [...Object.keys(g?.layers ?? {}), ...Object.keys(g?.smartLayers ?? {})]),
    ...(Array.isArray(steps) ? steps.map((s) => (s?.op === 'setDerivedStyle' ? s.args?.target : undefined)) : []),
    ...[on?.masters, on?.kerning].flatMap((list) => (Array.isArray(list) ? list.map((m) => m?.id) : [])),
  ].find(isSharedId);
}
