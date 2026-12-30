// The picture tool: a picture of a glyph for an MCP host, which has no canvas to look at
// (docs/design/agent-tool-api.md, "Doors"; issue #362). Read-only: it draws what the font draws in one
// master (live treatments and components drawn in) as a PNG, or a proposal's before, after and difference
// side by side, so the host's model or its person can judge a proposal before the designer accepts it.
//
//   const picture = createPictureTool();
//   createMcpServer({ session, tools, extraTools: [picture] })
//   await picture.run(session, { glyph: 'n', master: 'Bold', size: 256 })
//   await picture.run(session, { text: 'nnoo', pixels: 10 })
//     -> [{ type: 'text', text: '{"glyph":"n",…}' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data } }]
//
// It is an MCP tool only, not a model tool: the chat's model sees the canvas through its own tools, and
// its tool list changes only with a recorded run that says a change helps (rubric X10). The drawing is the
// session's own (src/agent/pictureTools.js), which the `picture` line of the command line calls too.
// It runs only on a surface whose manifest says render: png (src/surfaces/), and is refused elsewhere.

import { PICTURE_SIZE, PICTURE_LONG_EDGE, SMALL_PIXELS, CHANGE_LEGEND } from '../reference/index.js';
import { refusal } from '../surfaces/index.js';

/** The surface capability the tool cannot run without. */
const NEEDS = Object.freeze(['render:png']);

const DESCRIPTION = `A picture of one glyph in one master, as a PNG image: black ink on white, as the font draws it (live treatments and components drawn in), with gray lines for the baseline, the x-height, the cap height and the two sides of the advance width. With a proposal it shows three panels, left to right: the glyph before, after, and the difference (${CHANGE_LEGEND}); the glyph may be one the proposal changes or one built from a glyph it changes. With pixels, and a glyph or a text, it shows the letters as they come out at that many pixels per em, each pixel enlarged, in plain gray with no hinting. The text beside the image says how pixels map to font units. Use it to look at a shape or to judge a proposal before the designer accepts it. Effect: read-only.`;

const INPUT_SCHEMA = Object.freeze({
  type: 'object',
  properties: {
    glyph: { type: 'string', description: 'The glyph name. Default: the glyph in view, or with a proposal the first glyph it changes.' },
    master: { type: 'string', description: 'A master by name or id. Default: the master in view.' },
    size: { type: 'integer', minimum: PICTURE_SIZE.min, maximum: PICTURE_SIZE.max, description: `The height asked for, in pixels. Default ${PICTURE_SIZE.default}. The picture is this tall unless it would then be wider than ${PICTURE_LONG_EDGE} pixels (a wide glyph, or the three panels of a proposal), when it is scaled down to that width; the text beside the image gives the size it has.` },
    proposal: { type: 'string', description: 'An open proposal, as $p1: draw the glyph before and after it, and the difference.' },
    pixels: { type: 'integer', minimum: SMALL_PIXELS.min, maximum: SMALL_PIXELS.max, description: 'Draw at a small size, this many pixels per em, in place of size.' },
    text: { type: 'string', description: 'A word to draw in place of a glyph, with pixels; /name spells a glyph by its name.' },
  },
  additionalProperties: false,
});

/**
 * The picture tool, in the shape createMcpServer takes as an extra tool.
 * @returns {import('./mcp.js').ExtraTool}
 */
export function createPictureTool() {
  return {
    name: 'picture',
    description: DESCRIPTION,
    inputSchema: INPUT_SCHEMA,
    effect: 'read-only',
    needs: NEEDS,
    /** @param {any} session @param {any} input */
    async run(session, input = {}) {
      // The surface first, as every tool with a need is asked: refused whole before it reads anything.
      const no = refusal(NEEDS);
      if (no) throw new Error(`picture: ${no.problem}`);
      const unknown = Object.keys(input).filter((k) => !Object.hasOwn(INPUT_SCHEMA.properties, k));
      if (unknown.length) throw new Error(`picture: no argument ${unknown.join(', ')}; it takes ${Object.keys(INPUT_SCHEMA.properties).join(', ')}.`);
      const { toolContent, toolImages } = await session.tools.picture(input);
      return [
        { type: 'text', text: JSON.stringify(toolContent) },
        ...toolImages.map((/** @type {{ media_type: string, data: string }} */ im) => ({ type: 'image', source: { type: 'base64', media_type: im.media_type, data: im.data } })),
      ];
    },
  };
}
