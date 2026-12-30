// A master's id as the font has it. The id is a key of every glyph's layers, so a word that every JavaScript object has
// (constructor, toString) would be found where a glyph lacks the layer (#1277). Versions to 0.4.1 gave such ids, and a UFO
// can hold one. Each reader of a file that names a master by its id asks here, so all of them come to the same id: a save
// writes the new one in the UFO, and what was written before it (checkpoints, proposals, originals/) keeps the old.

/** Whether every object has a property of this name. @param {unknown} id @returns {id is string} */
export const isSharedId = (id) => typeof id === 'string' && id in Object.prototype;

/** The id the font has for one that a file holds. Two stars: one is what a second master with the same id gets. @param {string} id */
export const ownMasterId = (id) => (isSharedId(id) ? `${id}**` : id);

/** A layer in a master, by its id. @typedef {{ master?: unknown }} SubLayer */
/** @typedef {{ masters: Record<string, unknown>, intermediates?: Record<string, SubLayer>, smartLayers?: Record<string, unknown> }} GlyphRecord */
/** What of a checkpoint names a master. @typedef {{ name: string, masters: string[], defaultMaster?: unknown, glyphs: Record<string, GlyphRecord> }} NamesMasters */
/** What of its project fields does. @typedef {{ masters: { id: string }[], defaultMaster?: unknown, designspace?: { instances?: { linkedMaster?: unknown }[], intermediates?: SubLayer[] } | null }} ProjectFields */
/** What of a saved proposal does. @typedef {{ master?: unknown, base?: Record<string, object>, on?: { glyphs?: Record<string, { layers?: object, smartLayers?: object }>, masters?: { id?: unknown }[], kerning?: { id?: unknown }[] } }} HeldProposal */

/** @param {unknown} v @returns {v is object} */
const isTable = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** @param {unknown} v */
const ownIfText = (v) => (typeof v === 'string' ? ownMasterId(v) : v);
/** A table by master id. @template V @param {Record<string, V>} table */
const byOwnId = (table) => Object.fromEntries(Object.entries(table).map(([id, v]) => [ownMasterId(id), v]));

/** The links of a designspace's instances: instance id -> master id. @template T @param {T} links */
export const ownLinks = (links) => (isTable(links) ? Object.fromEntries(Object.entries(links).map(([id, m]) => [id, ownIfText(m)])) : links);

/** A checkpoint with the ids the font has. One that holds both the old id and the new cannot be told apart. @template {NamesMasters} T @param {T} checkpoint @returns {T} */
export function checkpointWithOwnIds(checkpoint) {
  if (![...checkpoint.masters, checkpoint.defaultMaster].some(isSharedId)) return checkpoint;
  const masters = checkpoint.masters.map(ownMasterId);
  if (new Set(masters).size < masters.length) throw new Error(`restore: ${checkpoint.name} has two masters whose ids cannot be told apart (${checkpoint.masters.filter(isSharedId).join(', ')}), so none of it was put back`);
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
export function sharedIdInProposal({ base, on, master }) {
  return [
    typeof master === 'string' ? master.split('~')[0] : undefined,
    ...Object.values(base ?? {}).flatMap((x) => Object.keys(x ?? {})),
    ...Object.values(on?.glyphs ?? {}).flatMap((g) => [...Object.keys(g?.layers ?? {}), ...Object.keys(g?.smartLayers ?? {})]),
    ...[on?.masters, on?.kerning].flatMap((list) => (Array.isArray(list) ? list.map((m) => m?.id) : [])),
  ].find(isSharedId);
}
