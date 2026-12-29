// Which way the runs of an act blend a glyph between masters (docs/design/masters-and-axes.md, "Drawing a new layer as the font has it"):
// as the font has it, or for a replayed act from before #1218 the older way, so that a saved script gives the font it gave.
//
//   blendOf(shared, opts)   what each run of the act takes (compose.js RunBlend); every call in src/agent and src/canvas says its way (lint, blend-way)
//   blendFrom(shared)       the act's way, for a session made to try something in (explain, a tried accept), which has no line of its own

/** @import { RunBlend } from '../core/compose.js' */
/** The way of the act a scratch session was made for; note: tells that act's script that the way mattered. @typedef {{ blend: 'font' | 'older', note: (quiet: boolean) => void }} BlendFrom */
/** @typedef {{ whoNow: () => { replay?: boolean }, blendFrom?: BlendFrom | null, script: { blendsAsFont: () => boolean, noteBlend: (quiet?: boolean) => void } }} BlendShared */

/**
 * A replayed act without BLEND_MARK blends the older way, and every other act the font's. A run in which the two ways differ is noted for the
 * script, which then says so before the act (BLEND_MARK).
 * @param {BlendShared} shared
 * @param {{ replay?: boolean, own?: 'font' | 'older', quiet?: boolean }} [opts] replay: the act is a replayed line's, where the caller has it; own: the way of the
 *   proposal that the act settles, which goes unless the line says otherwise; quiet: a run that lands nothing (a plan, a try of an accept, a proposal opened again), which the script says only where the act failed, since a replay must fail there too
 * @returns {Required<RunBlend>}
 */
export function blendOf(shared, { replay = !!shared.whoNow().replay, own, quiet = false } = {}) {
  const blend = replay && shared.script.blendsAsFont() ? 'font' : own ?? shared.blendFrom?.blend ?? (replay ? 'older' : 'font');
  return { blend, onBlend: () => { if (blend === 'font') noteOn(shared, quiet); } };
}

/** @param {BlendShared} shared @param {boolean} quiet */
const noteOn = (shared, quiet) => (shared.blendFrom ? shared.blendFrom.note(quiet) : shared.script.noteBlend(quiet));

/** Taken as the scratch session is made, before the act waits. @param {BlendShared} shared @returns {BlendFrom} */
export const blendFrom = (shared) => ({ blend: blendOf(shared).blend, note: (quiet) => noteOn(shared, quiet) });
