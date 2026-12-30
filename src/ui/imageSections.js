// The sections of the app a picture can be made of (issue #1091): `export image chat`. Data and pure functions, so Node tests read them.
//
//   IMAGE_SECTIONS               each: id, label, other words for it, the element, how to show it, and whether SVG is offered
//   sectionNamed(words, { svg })  the section an id, a label or another word means, or an error that lists them, or that says which can be SVG
//   pieces(height, scale, max)   the scale and the heights of the files a picture of this height needs

/** @typedef {{ id: string, label: string, words: string[], find: string, open: string, svg?: boolean, asSeen?: boolean, note?: string }} ImageSection */

/** @type {readonly ImageSection[]} */
export const IMAGE_SECTIONS = [
  { id: 'chat', label: 'Chat', words: ['chat feed', 'conversation', 'messages'], find: '#chat [data-chat-log]', open: 'open the Chat tab' },
  { id: 'canvas', label: 'Canvas', words: ['stage', 'letter', 'glyph'], find: '#canvas-wrap', open: 'open an editing view', svg: true },
  { id: 'split', label: 'Split view', words: ['second half', 'split half'], find: '#split-half', open: 'split the canvas (scene split letter)', svg: true },
  { id: 'glyphs', label: 'Glyph list', words: ['glyph pane'], find: '.pane-body:has(> [data-pane="glyphs"]:not([hidden]))', open: 'open the Glyphs pane', asSeen: true, note: 'Only the glyphs in view: the list draws no others. Scroll it for more' },
  { id: 'selection', label: 'Selection', words: ['inspector'], find: '#inspector', open: 'open the Selection pane' },
  { id: 'find', label: 'Find', words: ['find pane', 'command line'], find: '.pane-body:has(> [data-pane="find"]:not([hidden]))', open: 'open the Find pane' },
  { id: 'info', label: 'Info', words: ['numbers', 'selection numbers'], find: '#info', open: 'open the left pane' },
  { id: 'decisions', label: 'Proposals', words: ['decisions'], find: '#panel-decisions', open: 'open the Proposals tab' },
  { id: 'changes', label: 'Changes', words: ['undo steps', 'history'], find: '#panel-changes', open: 'open the Changes tab' },
  { id: 'problems', label: 'Problems', words: ['problem list'], find: '#panel-problems', open: 'open the Problems tab' },
  { id: 'window', label: 'The whole window', words: ['app', 'screen', 'everything', 'whole window'], find: 'body', open: '', asSeen: true },
];

/** @param {string} name @returns {string} */
const plain = (name) => name.trim().toLowerCase().replace(/^the\s+/, '').replace(/\s+/g, ' ');

/** @param {string | undefined} words @param {{ svg?: boolean }} [as] @returns {ImageSection} */
export function sectionNamed(words, { svg = false } = {}) {
  const want = plain(words ?? '');
  const s = IMAGE_SECTIONS.find((x) => [x.id, x.label, ...x.words].some((w) => plain(w) === want));
  if (s && svg && !s.svg) throw new Error(`export image: ${s.label} has no drawing to give as SVG; only ${IMAGE_SECTIONS.filter((x) => x.svg).map((x) => x.id).join(' and ')} can be SVG. Leave out --format svg for a PNG`);
  if (s) return s;
  throw new Error(`export image: ${want ? `there is no section "${words}"` : 'name a section'}. Sections: ${IMAGE_SECTIONS.map((x) => x.id).join(', ')}. Example: export image chat`);
}

/**
 * How a picture is cut where a browser cannot hold it in one: at half the sharpness first, then in several files.
 * @param {number} height in CSS pixels @param {number} scale pixels of the file to one of the screen @param {number} max the most pixels a canvas is high
 * @returns {{ scale: number, heights: number[] }}
 */
export function pieces(height, scale, max) {
  const fits = height * scale <= max ? scale : 1, each = Math.floor(max / fits);
  const heights = [];
  for (let left = height; left > 0; left -= each) heights.push(Math.min(left, each));
  return { scale: fits, heights };
}
