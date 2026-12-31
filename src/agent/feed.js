// The chat's feed for the person who reads it and the one who hears it (docs/design/screen-layout.md, issue #1319).
// createFeed keeps a feed that is read at its end at its end while it grows, leaves one that was scrolled up where it
// is, and shows a button that leads to the newest line. createSpoken is the one line a screen reader hears: what a turn
// has to say is held until the turn ends and said once, so an answer that comes in pieces is not read in pieces.

/** Whether a feed is at its end, give or take what a zoomed page rounds. @param {{ scrollHeight: number, scrollTop: number, clientHeight: number }} log */
export const atEnd = (log) => log.scrollHeight - log.scrollTop - log.clientHeight < 2;

/**
 * onAdded: hears of each element added to the feed, whoever added it.
 * The size of the feed and of each line in it is watched, so the feed follows what grows inside a line (an answer, a card
 * filled later) once in each frame, after the browser has laid it out, and nothing is measured for each piece of an answer.
 * @param {{ log: HTMLElement, button?: HTMLElement | null, onPress?: () => void, onAdded?: (el: Element) => void, signal: AbortSignal }} o
 */
export function createFeed({ log, button = null, onPress = () => {}, onAdded = () => {}, signal }) {
  let follows = true, top = log.scrollTop, height = log.clientHeight;
  /** The button takes its height from the feed, which the browser may move then: so it comes first, and the place is read after. */
  function see() {
    if (button && button.hidden !== follows) button.hidden = follows;
    if (follows) log.scrollTop = log.scrollHeight;
    height = log.clientHeight;
    top = log.scrollTop;
  }
  /** The reader's own doing: at the end, or no higher than the feed was left, since a line may have come after its last move, whose event comes late. */
  const followed = () => atEnd(log) || (follows && log.scrollTop >= top - 1);
  function end() { follows = true; see(); }
  const sizes = new ResizeObserver(() => {
    if (!log.clientHeight) { height = 0; return; } // a closed tab: the feed keeps what it was
    // Shown again, it stands where it was read, also where the browser forgot the place.
    if (!height) { if (!follows) log.scrollTop = top; } else follows = followed();
    see();
  });
  const lines = new MutationObserver((list) => {
    for (const m of list) {
      for (const n of m.removedNodes) if (n instanceof Element) sizes.unobserve(n);
      for (const n of m.addedNodes) if (n instanceof Element) { sizes.observe(n); onAdded(n); }
    }
  });
  log.addEventListener('scroll', () => {
    if (!height || !log.clientHeight) return; // a tab that closes or opens is no move of the reader's
    follows = followed();
    see();
  }, { signal, passive: true });
  // What the reader opens or folds in the feed stays where they are: it is no news to follow.
  log.addEventListener('click', () => requestAnimationFrame(() => { if (!signal.aborted && height && log.clientHeight) { follows = atEnd(log); see(); } }), { signal });
  button?.addEventListener('click', () => { end(); onPress(); }, { signal });
  sizes.observe(log);
  lines.observe(log, { childList: true });
  signal.addEventListener('abort', () => { sizes.disconnect(); lines.disconnect(); }, { once: true });
  return { end };
}

/** The most characters that are read out whole: longer words are in the feed, to be read at the reader's own pace. */
const WHOLE_CHARS = 400;

/** Words as they are said: on one line, or the other words where they are too long to hear at once. @param {string} text @param {string} long */
export function heard(text, long) {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > WHOLE_CHARS ? long : t;
}

/**
 * Words, or what gives them when they are said ('' for nothing): what waits for a turn's end may be settled by then.
 * @typedef {string | (() => string)} Words
 */

/** @param {{ region: HTMLElement | null, later?: (run: () => void) => unknown }} o later: when what was said outside a turn goes out, so what is said at one moment is one announcement */
export function createSpoken({ region, later = (run) => setTimeout(run, 0) }) {
  let held = false, /** @type {Words[]} */ words = [];
  /** The same words twice would be no change, and so not read. @param {string} text */
  const now = (text) => { if (region) region.textContent = region.textContent === text ? `${text}\u00a0` : text; };
  function out() {
    if (held) return;
    const text = words.map((w) => (typeof w === 'string' ? w : w())).filter(Boolean).join(' ');
    words = [];
    if (text) now(text);
  }
  return {
    now,
    /** @param {Words} text */
    say(text) {
      if (!text || words.includes(text)) return;
      words.push(text);
      if (!held) later(out);
    },
    /** What was said just before a turn goes out first: it is no news of that turn. */
    hold() { out(); held = true; },
    release() { held = false; out(); },
  };
}
