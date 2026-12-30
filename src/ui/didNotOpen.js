// What a pane says in its own place when it could not be drawn (docs/voice.md): what went wrong, what is kept, what to do next.

/**
 * The sentence for the pane, once the error is told to the page as one nobody caught, so that the Problems list and a report hold it
 * (src/diag/hooks.js). @param {string} what the pane's name, as its header has it @param {unknown} err @returns {string}
 */
export function didNotOpen(what, err) {
  const told = new Error(`${what} did not open: ${err instanceof Error ? err.message : err}`);
  if (err instanceof Error && err.stack) told.stack = err.stack;
  if (typeof globalThis.reportError === 'function') globalThis.reportError(told); else console.error(told);
  return `${what} did not open. Your font is not changed. Save it and reload the page. If this happens again, choose Report a problem… in the Stemma menu.`;
}
