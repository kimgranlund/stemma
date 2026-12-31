// An open over a project that is here with other work asks first (src/store/openHere.js); this gives the answer yes.
import assert from 'node:assert/strict';

/**
 * Open, be asked, and open again with that answer. asks: whether the question is to come; without one the first call's answer is given.
 * @param {(req: any) => Promise<any>} open importZip or importFiles of a store, or openZip or openFiles of a file service
 * @param {any} req @param {{ asks?: boolean }} [expected] @returns {Promise<any>}
 */
export async function replacing(open, req, { asks = true } = {}) {
  /** @type {any} */
  let first;
  try { first = await open(req); } catch (err) { if (!(/** @type {any} */ (err).here)) throw err; first = err; }
  assert.equal(!!first.here, asks, asks ? 'it asks before it replaces the one here' : 'it asks nothing');
  if (!first.here) return first;
  const r = await open({ ...req, replace: first.here.seen });
  assert.equal(r.here, undefined, 'and replaces it after a yes');
  return r;
}
