// The count of the public chat's calls: one Durable Object for the whole chat, which keeps one day (UTC) in its storage.
// Design: docs/design/model-gateway.md, "The public chat".

/** The slice of a Durable Object's storage used here. @typedef {{ get(key: string): Promise<any>, put(entries: Record<string, any>): Promise<void>, deleteAll(): Promise<void>, setAlarm(time: number): Promise<void> }} UsageStorage */

const DAY = 86_400_000;

/**
 * Counts one call for a visitor and for everyone, both or neither. over says whose limit is reached; own is the visitor's count of the day, and day the one it was counted in.
 * @param {UsageStorage} storage
 * @param {{ day: string, visitor: string, perVisitor: number | 'none', perDay: number | 'none' }} ask day as 2026-12-28; with 'none' a call is counted and never over
 * @returns {Promise<{ over: 'visitor' | 'day' | null, own: number, day: string }>}
 */
export async function take(storage, { day, visitor, perVisitor, perDay }) {
  const held = await storage.get('day');
  // A call stamped before midnight and counted after it belongs to the new day: it may not clear that day's counts.
  if (held !== undefined && day < held) day = held;
  if (held !== day) {
    await storage.deleteAll();
    await storage.put({ day });
    await storage.setAlarm(Date.parse(`${day}T00:00:00Z`) + 2 * DAY);
  }
  const all = (await storage.get('all')) ?? 0, own = (await storage.get(`v:${visitor}`)) ?? 0;
  if (perVisitor !== 'none' && own >= perVisitor) return { over: 'visitor', own, day };
  if (perDay !== 'none' && all >= perDay) return { over: 'day', own, day };
  await storage.put({ all: all + 1, [`v:${visitor}`]: own + 1 });
  return { over: null, own: own + 1, day };
}

export class Usage {
  /** @param {{ storage: UsageStorage }} state */
  constructor(state) {
    this.storage = state.storage;
    /** The call before, done or failed: each waits for it, so calls sent together are counted one at a time. @type {Promise<unknown>} */
    this.before = Promise.resolve();
  }

  /** @param {Request} request */
  async fetch(request) {
    const ask = await request.json();
    const mine = this.before.then(() => take(this.storage, ask));
    this.before = mine.catch(() => {});
    return Response.json(await mine);
  }

  /** Clears the last day when nobody comes back. */
  async alarm() { await this.storage.deleteAll(); }
}
