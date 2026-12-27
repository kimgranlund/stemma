// The `picture` line (src/agent/pictureTools.js): a glyph large, and a glyph or a word at a small size with each
// pixel enlarged. The MCP tool of the same name is held by test/doors.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSampleFont } from '../src/data/sampleFont.js';
import { createSession } from '../src/agent/session.js';
import { runCommand, runToolLine } from '../src/agent/cli.js';
import { createPictureTool } from '../src/doors/pictureTool.js';
import { useSurface } from '../src/surfaces/index.js';
import { renderOutlines, renderSmall } from '../src/reference/index.js';
import { decodePNG } from '../src/reference/png.js';
import { applyCalt } from '../src/core/alternates.js';
import { textToGlyphs } from '../src/core/text.js';
import { baseFont, withRule } from './support/alternates.js';
import { pictureInPool } from '../src/workers/jobs.js';

const fresh = () => createSession({ font: createSampleFont() });
/** A closed box of straight sides. @param {number} x @param {number} y @param {number} w @param {number} h */
const box = (x, y, w, h) => ({ closed: true, points: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map(([px, py]) => ({ x: px, y: py, kind: /** @type {const} */ ('line') })) });
/** The grey of each small pixel, read from the middle of its square. @param {{ png: Uint8Array, enlarged: number, width: number, height: number, pixel: { width: number, height: number } }} r */
async function greys(r) {
  const img = await decodePNG(r.png), n = r.enlarged;
  assert.deepEqual([img.width, img.height], [r.width, r.height]);
  return Array.from({ length: r.pixel.height }, (_, y) => Array.from({ length: r.pixel.width }, (_, x) => img.rgba[((y * n + (n >> 1)) * img.width + x * n + (n >> 1)) * 4]));
}
/** What a refused line says. @param {string} line */
const refusal = async (line) => { try { await runCommand(fresh(), line); } catch (err) { return String(/** @type {Error} */ (err).message); } return assert.fail(`${line} ran`); };

test('a small pixel is as dark as the share of it that ink covers, on a grid that starts at the origin and the baseline', async () => {
  // 100 units a pixel. A box of one and a half pixels by one, and a quarter of a pixel further right.
  const r = await renderSmall({ paths: [box(0, 0, 150, 100), box(300, 0, 50, 50)], width: 400, unitsPerEm: 1000, pixels: 10 });
  assert.equal(r.enlarged, 28);
  assert.deepEqual(r.pixel, { width: 6, height: 3, unitsPerPixel: 100, left: -1, baseline: 2 });
  const row = (await greys(r))[1];
  assert.deepEqual(row.map((v) => Math.round((255 - v) / 255 * 100) / 100), [0, 1, 0.5, 0, 0.25, 0]);
});

test('a small picture is enlarged by a whole number that fits, and one too wide at its true size is refused', async () => {
  const long = { paths: [box(0, 0, 9000, 500)], width: 9000, unitsPerEm: 1000, pixels: 10 };
  const r = await renderSmall({ ...long, longEdge: 500 });
  assert.equal(r.enlarged, 5);
  assert.ok(r.width <= 500);
  await assert.rejects(renderSmall({ ...long, longEdge: 80 }), /it is 92 × \d+ pixels, and a picture holds 80/);
});

test('a large picture keeps within the long edge it is given', async () => {
  const r = await renderOutlines({ outlines: [[box(0, 0, 4000, 500)]], box: { xMin: 0, xMax: 4000, yMin: 0, yMax: 700 }, size: 900, longEdge: 1000 });
  assert.ok(r.fitted && Math.max(r.width, r.height) <= 1000);
});

test('the line answers in text whoever runs it, also after a mark that names the agent, and within 1,568 pixels', async () => {
  for (const caller of ['person', 'shell', 'ci']) {
    const s = fresh();
    if (caller === 'shell') await runCommand(s, '# by agent');
    const r = await s.asCaller(caller, () => runCommand(s, 'picture n --size 64'));
    assert.equal(r.toolImages, undefined, caller);
    assert.equal(r.glyph, 'n', caller);
    assert.match(r.png, /^\d+ base64 characters/, caller);
  }
  const s = fresh();
  s.tools.edit([{ op: 'setWidth', args: { width: 9000 } }], { glyph: 'n' });
  assert.equal((await runCommand(s, 'picture n --size 1024')).image.width, 1568);
  assert.equal((await s.tools.picture({ glyph: 'n', size: 1024 })).toolContent.image.width, 2048);
});

test('a tool may not run the line, as the agent or as an MCP client, whose own picture tool draws a word small', async () => {
  const s = fresh();
  for (const by of /** @type {const} */ (['agent', 'mcp'])) await assert.rejects(runToolLine(s, 'picture n --pixels 9', { by }), /picture does not run in this tool: .*not been measured yet; read the glyph with inspect/, by);
  const was = useSurface('mcp');
  try {
    const [text, image] = await createPictureTool().run(s, { text: 'no', pixels: 10 });
    assert.deepEqual(JSON.parse(text.text).glyphs.map((/** @type {any} */ g) => g.glyph), ['n', 'o']);
    assert.equal(image.source.media_type, 'image/png');
  } finally { useSurface(was); }
});

test('the worker file itself answers with the picture, and answers any other task before it waits', async () => {
  /** @type {any[]} */
  const posted = [], self = { postMessage: (/** @type {any} */ m) => posted.push(m), onmessage: /** @type {any} */ (null) };
  const g = /** @type {any} */ (globalThis), had = Object.getOwnPropertyDescriptor(g, 'self');
  Object.defineProperty(g, 'self', { value: self, configurable: true, writable: true });
  try {
    await import('../src/workers/worker.js');
    const small = { paths: [box(0, 0, 500, 500)], width: 600, unitsPerEm: 1000, pixels: 10 };
    const done = self.onmessage({ data: { id: 1, task: { type: 'picture', small } } });
    self.onmessage({ data: { id: 2, task: { type: 'ping' } } });
    assert.deepEqual(posted.map((m) => m.id), [2], 'the other task is answered at once');
    await done;
    assert.equal(posted[1].ok, true, posted[1].error?.message);
    assert.deepEqual((posted[1].result.drawn ?? posted[1].result).png, (await renderSmall(small)).png);
  } finally { if (had) Object.defineProperty(g, 'self', had); else delete g.self; }
});

test('a small picture is bounded by its area too', async () => {
  await assert.rejects(renderSmall({ paths: [box(0, 0, 60000, 60000)], width: 60000, unitsPerEm: 1000, pixels: 10 }), /^Error: picture: at 10 pixels per em it is 602 × 602 pixels, .* Draw fewer pixels per em/);
  await assert.rejects(renderSmall({ paths: [], width: 300000, unitsPerEm: 1000, pixels: 10 }), /along its longer edge\. Draw fewer letters/);
});

test('the glyphs of a word are named in order, with kerning, each at its place in pixels', async () => {
  const s = fresh(), m = s.font.masters[0];
  const at = async () => (await runCommand(s, `picture --text nno --pixels 10 --master ${m.name}`)).glyphs;
  const before = await at(), px = s.font.unitsPerEm / 10;
  assert.deepEqual(before.map((/** @type {any} */ g) => g.glyph), ['n', 'n', 'o']);
  assert.ok(Math.abs(before[1].x - before[0].x - s.font.glyphs.n.layers[m.id].width / px) < 0.02);
  m.kerning = { ...m.kerning, n: { ...m.kerning?.n, o: (m.kerning?.n?.o ?? 0) - px } };
  const after = await at();
  assert.ok(Math.abs(before[2].x - after[2].x - 1) < 0.02, 'one pixel of kerning moves the o by one');
});

test('a small picture is of the master asked for, its letters and their places', async () => {
  const s = fresh(), [light, bold] = s.font.masters;
  s.tools.edit([{ op: 'setWidth', args: { width: 900 } }], { glyph: 'n', master: bold.name, allMasters: false });
  s.tools.edit([{ op: 'setWidth', args: { width: 600 } }], { glyph: 'n', master: light.name, allMasters: false });
  const draw = (/** @type {any} */ input, /** @type {any} */ m) => s.tools.picture({ pixels: 10, master: m.name, ...input });
  const places = async (/** @type {any} */ m) => (await draw({ text: 'nn' }, m)).toolContent.glyphs.map((/** @type {any} */ g) => g.x);
  const [a, b] = [await places(light), await places(bold)];
  assert.deepEqual([a[1] - a[0], b[1] - b[0]], [6, 9]);
  assert.notEqual((await draw({ glyph: 'o' }, light)).toolImages[0].data, (await draw({ glyph: 'o' }, bold)).toolImages[0].data);
});

test('a sixteenth of a pixel each way is seen', async () => {
  // One of 256 samples: a grid of 4 by 4 has a sample there or none.
  const [row] = (await greys(await renderSmall({ paths: [box(0, 0, 1000 / 160, 1000 / 160)], width: 100, unitsPerEm: 1000, pixels: 10 }))).filter((r) => r.some((v) => v < 255));
  assert.equal(Math.min(...row), 254);
});

test('a word is drawn with its contextual alternates', async () => {
  const s = createSession({ font: withRule(baseFont('Pictured'), ['B'], 'repeat') }), text = 'BBB';
  const want = applyCalt(s.font, textToGlyphs(s.font, text), { master: 'm1' }).runs.map((r) => r.glyph);
  assert.ok(want.includes('B.ss01'), 'the rule changes one of the letters');
  assert.deepEqual((await s.tools.picture({ text, pixels: 10 })).toolContent.glyphs.map((/** @type {any} */ g) => g.glyph), want);
});

test('what the line cannot draw is refused, and says why', async () => {
  for (const [line, says] of /** @type {[string, RegExp][]} */ ([
    ['picture n --size 256 --pixels 10', /give one of them/],
    ['picture n --text nn --pixels 10', /not both/],
    ['picture --text nn', /give its pixels per em/],
    ['picture n --proposal $p1 --pixels 10', /drawn large/],
    ['picture n --pixels 5', /from 6 to 24/],
    ['picture n --pixels 25', /from 6 to 24/],
    ['picture n --pixels ten', /from 6 to 24, not "ten"/],
    ['picture --text "n‽n" --pixels 10', /no glyph for ‽/],
    [`picture --text ${'n'.repeat(25)} --pixels 10`, /25 characters, .* at most 24/],
    ['picture n o', /one glyph, not 2/],
    ['picture n --hinted', /unknown option --hinted/],
    ['picture n --size', /--size needs a value/],
    ['picture nosuch', /no glyph nosuch/],
    ['picture n -- to see it', /takes no why/],
    ['picture n --master Nosuch', /no master Nosuch/],
  ])) assert.match(await refusal(line), says, line);
});

test('a space the font has no glyph for is refused by name', async () => {
  const s = fresh();
  for (const [name, g] of Object.entries(s.font.glyphs)) if (g.unicodes?.includes(32)) delete s.font.glyphs[name];
  await assert.rejects(async () => runCommand(s, 'picture --text "n n" --pixels 10'), /no glyph for a space/);
});

test('a picture is no stage of a pipeline, changes nothing, and is a comment in the script', async () => {
  assert.match(await refusal('find n / all | picture'), /cannot be a stage of a pipeline/);
  const s = fresh(), rev = s.font.rev;
  await runCommand(s, 'picture n --pixels 9');
  assert.equal(s.font.rev, rev);
  assert.match(s.scriptText(), /^# picture n --pixels 9 \(.*not replayed\)$/m);
});

test('a worker draws the same picture, and one drawn from an older font is drawn again', async () => {
  const { handleTask } = await import('../src/workers/tasks.js');
  const s = fresh(), want = await s.tools.picture({ glyph: 'o', pixels: 12 });
  let runs = 0;
  s.state.pool = { run: async (/** @type {any} */ task) => {
    if (task.type === 'picture' && !runs++) s.font.rev = (s.font.rev ?? 0) + 1;
    return handleTask(structuredClone(task));
  } };
  assert.deepEqual(await s.tools.picture({ glyph: 'o', pixels: 12 }), want);
  assert.equal(runs, 2);
});

test('each letter of a word is drawn at its place, not only named there', async () => {
  const s = fresh(), m = s.font.masters[0];
  s.tools.edit([{ op: 'setWidth', args: { width: 600 } }], { glyph: 'n' }); // six pixels at 10 per em
  const { toolContent: c, toolImages: [image] } = await s.tools.picture({ text: 'nn', pixels: 10, master: m.name });
  assert.deepEqual(c.glyphs, [{ glyph: 'n', x: 1 }, { glyph: 'n', x: 7 }]);
  const rows = await greys({ png: Uint8Array.from(Buffer.from(image.data, 'base64')), enlarged: c.drawn.enlarged, width: c.image.width, height: c.image.height, pixel: c.drawn });
  assert.ok(rows.some((row) => row.slice(1, 7).some((v) => v < 255)));
  for (const row of rows) assert.deepEqual(row.slice(7, 13), row.slice(1, 7));
});

test('a text of nothing or of two lines, a glyph with no layer there and a point that is nowhere are refused, and an empty glyph is said to be empty', async () => {
  const s = fresh(), m = s.font.masters[0], picture = (/** @type {any} */ input) => s.tools.picture({ pixels: 10, master: m.name, ...input });
  await assert.rejects(picture({ text: '' }), /the text is empty/);
  await assert.rejects(picture({ text: 'n\nn' }), /one line/);
  await assert.rejects(picture({ text: {} }), /text is the word to draw, as a string/);
  const { n } = s.font.glyphs, layer = n.layers[m.id];
  const as = (/** @type {any} */ now) => { s.font.glyphs.n = { ...n, layers: { ...n.layers, [m.id]: now } }; };
  as(undefined);
  await assert.rejects(picture({ glyph: 'n' }), new RegExp(`n has no layer in ${m.name}`));
  as({ ...layer, paths: [{ ...layer.paths[0], points: layer.paths[0].points.map((/** @type {any} */ q, /** @type {number} */ i) => (i ? q : { ...q, x: NaN })) }] });
  await assert.rejects(picture({ glyph: 'n' }), new RegExp(`n cannot be drawn in ${m.name}: path .* not a finite number`));
  as({ ...layer, paths: [], components: [] });
  assert.match((await picture({ glyph: 'n' })).toolContent.note, /^Nothing is filled: n has no closed path/);
  assert.equal((await picture({ glyph: 'o' })).toolContent.note, undefined);
});

test('a quadratic curve goes to the worker as one', async () => {
  const at = (/** @type {number} */ x, /** @type {number} */ y, /** @type {'line' | 'handle' | 'curve'} */ kind, /** @type {any} */ more = {}) => ({ x, y, kind, ...more });
  const small = { paths: [{ closed: true, points: [at(0, 0, 'line'), at(0, 900, 'handle'), at(900, 900, 'handle'), at(900, 0, 'curve', { ufoType: 'qcurve' })] }], width: 900, unitsPerEm: 1000, pixels: 10 };
  const [there, here] = [(await pictureInPool(null, fresh().font, { small })).drawn, await renderSmall(small)];
  assert.deepEqual(there.png, here.png);
  const cubic = { ...small, paths: [{ closed: true, points: small.paths[0].points.map(({ x, y, kind }) => ({ x, y, kind })) }] };
  assert.notDeepEqual((await renderSmall(cubic)).png, here.png);
});
