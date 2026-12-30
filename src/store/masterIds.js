// A master's id as the font has it. The id is a key of every glyph's layers, so a word that every JavaScript object has
// (constructor, toString) would be found where a glyph lacks the layer (#1277). Versions to 0.4.1 gave such ids, and a UFO
// can hold one. Each reader of a file that names a master by its id asks here, so all of them come to the same id: a save
// writes the new one in the UFO, and what was written before it (checkpoints, proposals, originals/) keeps the old.

/** Whether every object has a property of this name. @param {unknown} id @returns {id is string} */
export const isSharedId = (id) => typeof id === 'string' && id in Object.prototype;

/** The id the font has for one that a file holds. Two stars: one is what a second master with the same id gets. @param {string} id */
export const ownMasterId = (id) => (isSharedId(id) ? `${id}**` : id);
/** @typedef {(id: string) => string} OwnId */

/** The rule for a set of files that has these ids: one star more where another master has the id already. @param {readonly unknown[]} ids @returns {OwnId} */
export const ownIdAmong = (ids) => (id) => {
  let own = ownMasterId(id);
  if (own !== id) while (ids.includes(own)) own += '*';
  return own;
};

/** Whether a file's id is written as the other now. @param {string} was @param {string} now */
export const isOwnFor = (was, now) => isSharedId(was) && now.startsWith(ownMasterId(was)) && /^\*+$/.test(now.slice(was.length));

/** A layer in a master, by its id. @typedef {{ master?: unknown }} SubLayer */
/** @typedef {{ masters: Record<string, unknown>, intermediates?: Record<string, SubLayer>, smartLayers?: Record<string, unknown> }} GlyphRecord */
/** What of a checkpoint names a master. @typedef {{ name: string, masters: string[], defaultMaster?: unknown, glyphs: Record<string, GlyphRecord> }} NamesMasters */
/** What of its project fields does. @typedef {{ masters: { id: string }[], defaultMaster?: unknown, designspace?: { instances?: { linkedMaster?: unknown }[], intermediates?: SubLayer[] } | null, system?: unknown }} ProjectFields */
/** What of a saved proposal does. @typedef {{ master?: unknown, base?: Record<string, object>, steps?: unknown, on?: { glyphs?: Record<string, { layers?: object, smartLayers?: object }>, masters?: { id?: unknown }[], kerning?: { id?: unknown }[] } }} HeldProposal */

/** @param {unknown} v @returns {v is object} */
const isTable = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** @param {unknown} v @param {OwnId} [own] */
const ownIfText = (v, own = ownMasterId) => (typeof v === 'string' ? own(v) : v);
/** A table by master id. @template V @param {Record<string, V>} table @param {OwnId} [own] */
const byOwnId = (table, own = ownMasterId) => Object.fromEntries(Object.entries(table).map(([id, v]) => [own(id), v]));

/** The links of a designspace's instances: instance id -> master id. @template T @param {T} links @param {OwnId} own */
export const ownLinks = (links, own) => (isTable(links) ? Object.fromEntries(Object.entries(links).map(([id, m]) => [id, ownIfText(m, own)])) : links);

/** The system spec, whose values are by master. @template T @param {T} system @param {OwnId} [own] @returns {T} */
export const ownSystem = (system, own) => (isTable(system) && 'masters' in system && isTable(system.masters) ? { ...system, masters: byOwnId({ ...system.masters }, own) } : system);

/** A drawn glyph's record (src/core/skeleton.js), whose values and hashes are by master. @template T @param {T} rec @param {OwnId} [own] @returns {T} */
export function ownRecord(rec, own) {
  if (!isTable(rec)) return rec;
  const { values, drawn, copied } = /** @type {Record<string, unknown>} */ (rec);
  return { ...rec, ...(isTable(values) ? { values: byOwnId({ ...values }, own) } : {}), ...(isTable(drawn) ? { drawn: byOwnId({ ...drawn }, own) } : {}), ...(Array.isArray(copied) ? { copied: copied.map((id) => ownIfText(id, own)) } : {}) };
}
/** The fields of a glyph, of which that record names masters. @template {object} T @param {T} fields @returns {T} */
export const fieldsWithOwnIds = (fields) => ('skeleton' in fields ? { ...fields, skeleton: ownRecord(fields.skeleton) } : fields);
/** The record as a file from before holds it, to compare with that file's hash. @template T @param {T} rec @returns {T} */
export const recordAsBefore = (rec) => ownRecord(rec, (id) => (id.endsWith('**') && isSharedId(id.slice(0, -2)) ? id.slice(0, -2) : id));

/**
 * A checkpoint with the ids the font has. Where it holds both the old id and the new, or the font's files did, its masters cannot be told apart.
 * @template {NamesMasters} T @param {T} checkpoint @param {readonly string[]} ids the font's @returns {T}
 */
export function checkpointWithOwnIds(checkpoint, ids) {
  if (![...checkpoint.masters, checkpoint.defaultMaster].some(isSharedId)) return checkpoint;
  const masters = checkpoint.masters.map(ownMasterId);
  const unsure = checkpoint.masters.find((id) => isSharedId(id) && (checkpoint.masters.includes(ownMasterId(id)) || ids.includes(`${ownMasterId(id)}*`)));
  if (unsure) throw new Error(`restore: which master of ${checkpoint.name} has the id ${unsure} and which ${ownMasterId(unsure)} cannot be told apart, so none of it was put back. Restore another checkpoint`);
  const glyphs = Object.fromEntries(Object.entries(checkpoint.glyphs).map(([id, rec]) => [id, {
    ...rec, masters: byOwnId(rec.masters),
    ...(isTable(rec.smartLayers) ? { smartLayers: byOwnId(rec.smartLayers) } : {}),
    ...(isTable(rec.intermediates) ? { intermediates: Object.fromEntries(Object.entries(rec.intermediates).map(([iid, x]) => [iid, isTable(x) ? { ...x, master: ownIfText(x.master) } : x])) } : {}),
  }]));
  return { ...checkpoint, masters, defaultMaster: ownIfText(checkpoint.defaultMaster), glyphs };
}

/** The project fields of a checkpoint with the ids the font has. No derived italic is among them: none could be made for such a master. @template {ProjectFields} T @param {T} project @returns {T} */
export function projectWithOwnIds(project) {
  if (!project.masters.some((m) => isSharedId(m?.id))) return project;
  const { designspace: space } = project;
  return {
    ...project, masters: project.masters.map((m) => ({ ...m, id: ownMasterId(m.id) })), defaultMaster: ownIfText(project.defaultMaster),
    ...(project.system ? { system: ownSystem(project.system) } : {}),
    ...(space ? { designspace: {
      ...space,
      ...(space.instances ? { instances: space.instances.map((i) => (i.linkedMaster === undefined ? i : { ...i, linkedMaster: ownIfText(i.linkedMaster) })) } : {}),
      ...(space.intermediates ? { intermediates: space.intermediates.map((im) => ({ ...im, master: ownIfText(im.master) })) } : {}),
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
