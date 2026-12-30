// What a pane says in its own place when it could not be drawn (docs/voice.md): what went wrong, what is kept, what to do next.

/** @param {string} what the pane's name, as its header has it @returns {string} */
export const didNotOpen = (what) => `${what} did not open. Your font is not changed. Save it and reload the page. If this happens again, choose Report a problem… in the Stemma menu.`;
