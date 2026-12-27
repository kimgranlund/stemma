// Pictures of the app's sections (issue #1091): the list, the command and who may run it. The drawing needs a page: scripts/section-image-smoke.cjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSampleFont } from '../src/data/sampleFont.js';
import { createSession } from '../src/agent/session.js';
import { runCommand } from '../src/agent/cli.js';
import { registry } from '../src/kernel/index.js';
import { createModelTools } from '../src/tools/modelTools.js';
import { IMAGE_SECTIONS, pieces, sectionNamed } from '../src/ui/imageSections.js';
import { xmlText } from '../src/ui/sectionImage.js';
import { cmdkItems } from '../src/ui/cmdk.js';

const tools = createModelTools(registry);

/** A session with a files service and a page that takes pictures, and what it was asked for. */
function withPage() {
  const s = createSession({ font: createSampleFont(), glyph: 'n' });
  /** @type {any[]} */
  const asked = [];
  s.files = /** @type {any} */ ({ export: (/** @type {any} */ r) => ({ exported: `font.${r.format}` }) });
  s.sectionPicture = async (/** @type {string} */ name, /** @type {{ svg: boolean }} */ { svg }) => { asked.push([sectionNamed(name).id, svg]); return { exported: `stemma-${sectionNamed(name).id}.png` }; };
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
  assert.equal(/** @type {any} */ (await runCommand(s, 'export otf')).exported, 'font.otf');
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
  for (const by of /** @type {const} */ (['agent', 'mcp', 'web'])) {
    const r = await tools.dispatch(s, 'project', { action: 'export', format: 'image' }, { by });
    assert.ok(r.isError, `${by}: the tool`);
    await assert.rejects(async () => s.asCaller(by, () => runCommand(s, 'export image chat'), { untilSettled: true }), /the person's step/, `${by}: a typed line`);
  }
  await assert.rejects(async () => s.tools.project({ action: 'export', format: 'image', section: 'chat' }), /the person's step; ask them to run "export image", the part/);
  assert.deepEqual(asked, []);
  delete s.sectionPicture;
  await assert.rejects(async () => runCommand(s, 'export image chat'), /no screen here/);
});

test('⌘K offers the pictures when a picture is asked for', () => {
  const values = (/** @type {string} */ q) => cmdkItems(q, { font: createSampleFont() }).map((i) => `${i.kind}:${i.value}`);
  assert.deepEqual(values('picture of the chat').slice(0, 1), ['run:export image chat']);
  assert.equal(values('screenshot')[0], 'run:export image window');
  for (const q of ['screen', 'pic', 'ima', 'split screen']) assert.ok(!values(q).some((v) => v.includes('export image')), q);
  assert.deepEqual(values('export image chat'), ['run:export image chat'], 'the typed line, once');
  assert.ok(values('export picture canvas').includes('run:export image canvas'));
  assert.ok(!values('chat').some((v) => v.includes('export image')), 'the section alone offers none');
  assert.equal(values('why is the picture blurry')[0], 'ask:why is the picture blurry');
});

test('a text in the picture is written so that an XML file may hold it, in an attribute and between tags', () => {
  assert.equal(xmlText('what does ]]> mean, <b> & "this"?'), 'what does ]]&gt; mean, &lt;b&gt; &amp; &quot;this&quot;?');
});
