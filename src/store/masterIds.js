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
 * files copied by hand give, it ends in **2. That end is given for nothing else, so the ids tell it also after a save.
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

/** A layer in a master, by its id. @typedef {{ master?: unknown }} SubLayer */
/** @typedef {{ masters: Record<string, unknown>, intermediates?: Record<string, SubLayer>, smartLayers?: Record<string, unknown> }} GlyphRecord */
/** What of a checkpoint names a master. @typedef {{ name: string, masters: string[], defaultMaster?: unknown, glyphs: Record<string, GlyphRecord> }} NamesMasters */
/** What of its project fields does. @typedef {{ masters: { id: string }[], defaultMaster?: unknown, designspace?: { instances?: { linkedMaster?: unknown }[], intermediates?: SubLayer[] } | null, system?: unknown }} ProjectFields */
/** What of a saved proposal does. @typedef {{ master?: unknown, base?: Record<string, object>, steps?: unknown, on?: { glyphs?: Record<string, { layers?: object, smartLayers?: object }>, masters?: { id?: unknown }[], kerning?: { id?: unknown }[] } }} HeldProposal */

/** @param {unknown} v @returns {v is object} */
const isTable = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** @param {unknown} v @param {OwnId} own */
const ownIfText = (v, own) => (typeof v === 'string' ? own(v) : v);
/** A table by master id. @template V @param {Record<string, V>} table @param {OwnId} own */
const byOwnId = (table, own) => Object.fromEntries(Object.entries(table).map(([id, v]) => [own(id), v]));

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

/** A checkpoint with the ids the font has. @template {NamesMasters} T @param {T} checkpoint @param {OwnId} own @returns {T} */
export function checkpointWithOwnIds(checkpoint, own) {
  if (![...checkpoint.masters, checkpoint.defaultMaster].some(isSharedId)) return checkpoint;
  const glyphs = Object.fromEntries(Object.entries(checkpoint.glyphs).map(([id, rec]) => [id, {
    ...rec, masters: byOwnId(rec.masters, own),
    ...(isTable(rec.smartLayers) ? { smartLayers: byOwnId(rec.smartLayers, own) } : {}),
    ...(isTable(rec.intermediates) ? { intermediates: Object.fromEntries(Object.entries(rec.intermediates).map(([iid, x]) => [iid, isTable(x) ? { ...x, master: ownIfText(x.master, own) } : x])) } : {}),
  }]));
  return { ...checkpoint, masters: checkpoint.masters.map(own), defaultMaster: ownIfText(checkpoint.defaultMaster, own), glyphs };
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
