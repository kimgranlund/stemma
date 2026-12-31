// The chat's feed for the person who reads it and the one who hears it (docs/design/screen-layout.md, issue #1319).
// createFeed keeps a feed that is read at its end at its end while it grows, leaves one that was scrolled up where it
// is, and shows a button that leads to the newest line. createSpoken is the one line a screen reader hears: what a turn
// has to say is held until the turn ends and said once, so an answer that comes in pieces is not read in pieces.

/** Whether a feed is at its end, give or take what a zoomed page rounds. @param {{ scrollHeight: number, scrollTop: number, clientHeight: number }} log */
export const atEnd = (log) => log.scrollHeight - log.scrollTop - log.clientHeight < 2;

/**
 * onAdded: hears of each element added to the feed, whoever added it. grew() is for what grows inside one, as an answer does.
 * @param {{ log: HTMLElement, button?: HTMLElement | null, onPress?: () => void, onAdded?: (el: Element) => void, signal: AbortSignal }} o
 */
export function createFeed({ log, button = null, onPress = () => {}, onAdded = () => {}, signal }) {
  let follows = true, top = log.scrollTop, height = log.clientHeight;
  function see() {
    height = log.clientHeight;
    if (height) top = log.scrollTop;
    if (button && button.hidden !== follows) button.hidden = follows;
  }
  function end() { follows = true; log.scrollTop = log.scrollHeight; see(); }
  function grew() {
    // A feed in a closed tab has no height and keeps what it was. One scrolled up a moment ago stands higher than it was
    // left, before the browser's event has told.
    if (log.clientHeight) follows = atEnd(log) || (follows && log.scrollTop >= top - 1);
    if (follows) end(); else see();
  }
  log.addEventListener('scroll', () => {
    if (log.clientHeight !== height) return; // the pane changed and not the reader's place: the observer below decides
    follows = atEnd(log);
    see();
  }, { signal, passive: true });
  button?.addEventListener('click', () => { end(); onPress(); }, { signal });
  if (typeof ResizeObserver === 'function') {
    const sizes = new ResizeObserver(() => { if (log.clientHeight) { follows ||= atEnd(log); if (follows) end(); else see(); } else height = 0; });
    sizes.observe(log);
    signal.addEventListener('abort', () => sizes.disconnect(), { once: true });
  }
  if (typeof MutationObserver === 'function') {
    const lines = new MutationObserver((list) => {
      grew();
      for (const m of list) for (const n of m.addedNodes) if (n instanceof Element) onAdded(n);
    });
    lines.observe(log, { childList: true });
    signal.addEventListener('abort', () => lines.disconnect(), { once: true });
  }
  return { grew, end };
}

/** The most characters that are read out whole: longer words are in the feed, to be read at the reader's own pace. */
const WHOLE_CHARS = 400;

/** Words as they are said: on one line, or the other words where they are too long to hear at once. @param {string} text @param {string} long */
export function heard(text, long) {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > WHOLE_CHARS ? long : t;
}

/** @param {{ region: HTMLElement | null, later?: (run: () => void) => unknown }} o later: when what was said outside a turn goes out, so what is said at one moment is one announcement */
export function createSpoken({ region, later = (run) => setTimeout(run, 0) }) {
  let held = false, /** @type {string[]} */ words = [];
  /** The same words twice would be no change, and so not read. @param {string} text */
  const now = (text) => { if (region) region.textContent = region.textContent === text ? `${text}\u00a0` : text; };
  function out() {
    if (held || !words.length) return;
    now(words.join(' '));
    words = [];
  }
  return {
    now,
    /** @param {string} text */
    say(text) {
      if (!text || words.includes(text)) return;
      words.push(text);
      if (!held) later(out);
    },
    hold() { held = true; },
    release() { held = false; out(); },
  };
}
