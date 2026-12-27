// Pictures of the app's sections (issue #1091): the list, the command and who may run it. The drawing needs a page: scripts/section-image-smoke.cjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSampleFont } from '../src/data/sampleFont.js';
import { createSession } from '../src/agent/session.js';
import { runCommand } from '../src/agent/cli.js';
import { setup } from './support/files.js';
import { registry } from '../src/kernel/index.js';
import { createModelTools } from '../src/tools/modelTools.js';
import { IMAGE_SECTIONS, pieces, sectionNamed } from '../src/ui/imageSections.js';
import { cmdkItems } from '../src/ui/cmdk.js';

const tools = createModelTools(registry);

/** A session with a files service and a page that takes pictures, and what it was asked for. */
function withPage() {
  const { session: s } = setup();
  /** @type {any[]} */
  const asked = [];
  s.sectionPicture = async (/** @type {string} */ name, /** @type {{ svg: boolean, show?: boolean }} */ { svg, show }) => { asked.push([sectionNamed(name).id, svg, ...(show ? ['shown'] : [])]); return { exported: `stemma-${sectionNamed(name).id}.png` }; };
  s.pictureAsked = (/** @type {string} */ name, /** @type {{ svg: boolean }} */ as) => { const { id, label, note } = sectionNamed(name, as); return { section: id, label, note }; };
  return { s, asked };
}

test('a section is found by its id, its label and its other words, and no word means two', () => {
  for (const x of IMAGE_SECTIONS) for (const w of [x.id, x.label, `the ${x.id}`, ...x.words]) assert.equal(sectionNamed(w).id, x.id, w);
  assert.throws(() => sectionNamed('toolbar'), /no section "toolbar"\. Sections: chat, canvas/);
  assert.throws(() => sectionNamed(''), /name a section/);
  const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const x of IMAGE_SECTIONS) for (const [, id] of x.find.matchAll(/#([\w-]+)/g)) assert.ok(page.includes(`id="${id}"`), `${x.id}: #${id} is in index.html`);
});

test('a picture too high for one file is drawn at screen size, then cut into several', () => {
  assert.deepEqual(pieces(1000, 2, 65000), { scale: 2, heights: [1000] });
  assert.deepEqual(pieces(40000, 2, 65000), { scale: 1, heights: [40000] });
  assert.deepEqual(pieces(150000, 2, 65000), { scale: 1, heights: [65000, 65000, 20000] });
});

test('export image asks the page for the picture, and its line is a comment no replay repeats', async () => {
  const { s, asked } = withPage();
  await runCommand(s, 'export image chat');
  await runCommand(s, 'export image whole window');
  await runCommand(s, 'export image canvas --format svg');
  assert.deepEqual(asked, [['chat', false], ['window', false], ['canvas', true]]);
  const { text } = await s.scriptFile({});
  assert.deepEqual(text.split('\n').filter((l) => l.includes('export image')), ['chat', 'whole window', 'canvas --format svg'].map((x) => `# export image ${x} (a project file step, not replayed)`));
  assert.equal(/** @type {any} */ (await runCommand(s, 'export otf')).exported, 'StemmaTest-otf.zip');
});

test('export image takes only its own flag, and --format is not for fonts', async () => {
  const { s, asked } = withPage();
  await assert.rejects(async () => runCommand(s, 'export image chat --propose'), /--propose is for font files/);
  await assert.rejects(async () => runCommand(s, 'export image chat --format gif'), /png or svg/);
  await assert.rejects(async () => runCommand(s, 'export otf --format svg'), /--format is for a picture/);
  await assert.rejects(async () => runCommand(s, 'export image'), /name a section/);
  assert.deepEqual(asked, []);
});

test('only the person takes a picture, and only where there is a screen', async () => {
  const { s, asked } = withPage();
  for (const by of /** @type {const} */ (['mcp', 'web'])) {
    const r = await tools.dispatch(s, 'project', { action: 'export', format: 'image' }, { by });
    assert.ok(r.isError, `${by}: the tool`);
    await assert.rejects(async () => s.asCaller(by, () => runCommand(s, 'export image chat'), { untilSettled: true }), /the person's step/, `${by}: a typed line`);
  }
  assert.equal(s.state.exports.size, 0);
  assert.deepEqual(asked, []);
  delete s.sectionPicture;
  await assert.rejects(async () => runCommand(s, 'export image chat'), /no screen here/);
  await assert.rejects(async () => runCommand(s, 'export image chat', { by: 'agent' }), /no screen here/, 'nor is one held where there is none');
});

test('the agent asks for a picture in words, and it is taken at the person\'s click, of the screen as it is then', async () => {
  const { s, asked } = withPage(), accept = (/** @type {string} */ id) => runCommand(s, `accept ${id}`);
  s.font.settings = { ...s.font.settings, agent: { reviewThreshold: { glyphs: 20 }, alwaysPropose: [] } };
  for (const line of ['export image toolbar', 'export image', 'export image chat --format svg']) await assert.rejects(async () => runCommand(s, line, { by: 'agent' }), /export image: (there is no section|name a section|Chat has no drawing)/, line);
  assert.equal(s.state.exports.size, 0, 'what no picture can be made of is refused at once, and not at the click');
  const r = await runCommand(s, 'export image the glyph pane', { by: 'agent' });
  assert.deepEqual([r.proposal, r.section, asked], ['$p1', 'glyphs', []], 'held, also where the font lets its other exports go through');
  const held = s.state.exports.get('$p1');
  assert.deepEqual([held.caller, held.why, held.summary.contents], ['agent', 'Export a picture: Glyph list', 'PNG, as it is on screen when you accept']);
  assert.match(held.summary.notes[0], /^Only the glyphs in view/);
  await assert.rejects(async () => runCommand(s, 'accept $p1', { by: 'agent' }), /only the person accepts it/);
  await runCommand(s, 'edit setWidth width=640 -- Wider');
  const page = s.sectionPicture;
  s.sectionPicture = async () => { throw new Error('First open the Glyphs pane'); };
  await assert.rejects(async () => accept('$p1'), /First open the Glyphs pane/);
  assert.equal(s.state.exports.size, 1, 'it stays open when the picture cannot be made');
  s.sectionPicture = /** @type {any} */ (undefined);
  await assert.rejects(async () => accept('$p1'), /no screen here/);
  s.sectionPicture = page;
  assert.deepEqual(await accept('$p1'), { accepted: '$p1', exported: 'stemma-glyphs.png' }, 'an edit since does not make it stale');
  assert.deepEqual([asked, s.state.exports.size], [[['glyphs', false, 'shown']], 0]);
  await accept((await runCommand(s, 'export image canvas --format svg', { by: 'agent' })).proposal);
  assert.deepEqual(asked[1], ['canvas', true, 'shown']);
  const { proposal } = await runCommand(s, 'export image chat', { by: 'agent' });
  await runCommand(s, `reject ${proposal}`, { by: 'agent' });
  assert.deepEqual([asked.length, s.state.exports.size], [2, 0]);
  assert.match((await s.scriptFile({})).text, /^# export image chat \(a project file step, not replayed\)$/m);
});

test('a picture that waits is not saved with the project: it is of this screen', async () => {
  const { session: s, run, rootFS } = setup();
  Object.assign(s, { sectionPicture: async () => ({ exported: 'stemma-chat.png' }), pictureAsked: () => ({ section: 'chat', label: 'Chat' }) });
  await runCommand(s, 'export image chat', { by: 'agent' });
  await runCommand(s, 'export otf', { by: 'agent' });
  const { projectId } = await run('save');
  assert.equal([...rootFS.files.keys()].filter((p) => p.includes('/proposals/')).length, 1, 'the font export alone has a file');
  await run('new Other --discard');
  await run(`open ${projectId} --discard`);
  assert.deepEqual([...s.state.exports.values()].map((/** @type {any} */ p) => p.format), ['otf']);
});

test('⌘K offers the pictures when a picture is asked for', () => {
  const values = (/** @type {string} */ q) => cmdkItems(q, { font: createSampleFont() }).map((i) => `${i.kind}:${i.value}`);
  assert.deepEqual(values('picture of the chat').slice(0, 1), ['run:export image chat']);
  assert.equal(values('screenshot')[0], 'run:export image window');
  for (const q of ['picture n', 'picture n --size 256', 'picture --text nnoo --pixels 10']) assert.deepEqual(values(q), [`run:${q}`], 'a glyph or a word is the command\'s');
  assert.deepEqual(values('picture of the chat'), ['run:export image chat'], 'no line that would be refused');
  assert.deepEqual([values('picture')[0], values('picture').at(-1)], ['run:export image chat', 'run:picture']);
  for (const q of ['screen', 'pic', 'ima', 'split screen']) assert.ok(!values(q).some((v) => v.includes('export image')), q);
  assert.deepEqual(values('export image chat'), ['run:export image chat'], 'the typed line, once');
  assert.ok(values('export picture canvas').includes('run:export image canvas'));
  assert.ok(!values('chat').some((v) => v.includes('export image')), 'the section alone offers none');
  assert.equal(values('why is the picture blurry')[0], 'ask:why is the picture blurry');
});
