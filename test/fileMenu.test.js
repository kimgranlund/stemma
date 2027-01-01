// The File menu's own opening message (src/ui/fileMenu.js): a file chosen in the menu is opened by the store, and
// what the open found reaches the page's status line. The words themselves are test/skills.test.js's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSampleFont } from '../src/data/sampleFont.js';
import { runCommand } from '../src/agent/cli.js';
import { createSession } from '../src/agent/session.js';
import { createDirectoryFS, createMemoryFS } from '../src/store/fs.js';
import { createProjectStore } from '../src/store/store.js';
import { saveProject } from '../src/store/project.js';
import { unzipTree, zipTree } from '../src/store/zip.js';
import { mountFileControls } from '../src/ui/fileMenu.js';
import { dirHandle } from './fixtures/dirHandle.js';

/** Just enough of an element for the menu: a selector finds the same bare element each time, and nothing is parsed or drawn. */
function fakeElement() {
  /** @type {Map<string, any>} */
  const found = new Map(), classes = new Set();
  return /** @type {any} */ ({
    classList: {
      toggle(/** @type {string} */ name, /** @type {boolean} */ on) { if (on) classes.add(name); else classes.delete(name); },
      contains: (/** @type {string} */ name) => classes.has(name),
    },
    removeAttribute(/** @type {string} */ name) { delete (/** @type {any} */ (this))[name]; },
    dataset: {}, innerHTML: '', textContent: '', addEventListener() {}, close() {}, contains: () => false, hasAttribute: () => false, querySelectorAll: () => [],
    querySelector(/** @type {string} */ selector) { if (!found.has(selector)) found.set(selector, fakeElement()); return found.get(selector); },
  });
}

/** Set globals for one test, and put back what was there. @param {import('node:test').TestContext} t @param {Record<string, any>} values */
function globals(t, values) {
  for (const [name, value] of Object.entries(values)) {
    const was = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => { if (was) Object.defineProperty(globalThis, name, was); else delete (/** @type {any} */ (globalThis)[name]); });
  }
}

/** The store worker the menu starts, in this thread. @param {any} store */
const workerOf = (store) => class {
  async postMessage(/** @type {any} */ msg) {
    const { id, method, args } = structuredClone(msg);
    const data = await store.request(method, args).then((/** @type {any} */ result) => ({ id, ok: true, result }), (/** @type {any} */ error) => ({ id, ok: false, error: { message: error.message, name: error.name } }));
    /** @type {any} */ (this).onmessage({ data: structuredClone(data) });
  }
};

test('the unsaved dot keeps its label until the first save restores visible text', async (t) => {
  const store = createProjectStore(createMemoryFS()), el = fakeElement();
  globals(t, { window: new EventTarget(), document: Object.assign(new EventTarget(), { documentElement: fakeElement() }), Worker: workerOf(store) });
  const session = createSession({ font: createSampleFont(), glyph: 'n' });
  const menu = mountFileControls({ session, el });
  t.after(() => menu.dispose());
  await session.tools.edit([{ op: 'setFamilyName', args: { familyName: 'Example Sans' } }], { why: 'Edit before saving.' });
  const state = el.querySelector('[data-act="save-state"]'), label = state.querySelector('[data-save-label]');
  assert.equal(state.title, 'Not saved yet');
  assert.equal(label.textContent, state.title);
  assert.ok(label.classList.contains('visually-hidden'));
  await el.querySelector('[data-act="save"]').onclick();
  assert.equal(state.title, undefined);
  assert.equal(label.textContent, 'Saved');
  assert.ok(!label.classList.contains('visually-hidden'));
});

test('a zip opened from the File menu puts what the open found in the status line (#731)', async (t) => {
  const store = createProjectStore(createMemoryFS());
  globals(t, { window: new EventTarget(), document: Object.assign(new EventTarget(), { documentElement: fakeElement() }), Worker: workerOf(store) });
  t.mock.method(console, 'info', () => {}); // the menu logs each open's report

  // A project whose o.glif holds n's id, as an editor that copies a glyph leaves it.
  const font = createSampleFont();
  for (const [i, g] of Object.values(font.glyphs).entries()) /** @type {any} */ (g).id = `01MADJC70GSD1TRYG0AA8X000${i}`;
  font.glyphs.o.id = font.glyphs.n.id;
  const fs = createMemoryFS();
  await saveProject(fs, font);
  const files = new Map();
  for (const path of await fs.list()) files.set(path, await fs.read(path));
  const bytes = await zipTree(files);

  const el = fakeElement();
  /** @type {string[]} */
  const said = [], told = /** @type {string[]} */ ([]);
  /** @type {any[]} */
  const failed = [];
  const menu = mountFileControls({ session: createSession({ font: createSampleFont(), glyph: 'n' }), el, tell: (/** @type {string} */ m) => told.push(m), onStatus: (m) => said.push(m), onFailed: (f) => failed.push(f) });
  t.after(() => menu.dispose());
  const target = { files: [{ name: 'Copied.stemma.zip', arrayBuffer: async () => bytes.slice().buffer }], value: 'Copied.stemma.zip' };
  await el.querySelector('[data-act="zip-input"]').onchange({ target });
  assert.deepEqual(failed, []);
  assert.deepEqual(said, ['Opened Stemma Test from Copied.stemma.zip · 1 glyph had the Stemma glyph id of another glyph: o had n\'s']);
  // The first save says it goes ahead with what was read, and only the first (#737).
  await el.querySelector('[data-act="save"]').onclick();
  assert.match(said[1], /^1 file kept as it was in originals\/ · Saved [^·]*$/);
  assert.deepEqual([said[1].match(/saved/gi)?.length, said[1].match(/kept/g)?.length], [1, 1]);
  assert.match(told.filter(Boolean).join('|'), /^1 thing changed or left out on opening is now saved that way\. 1 file is kept as it was in originals\/[^|]*$/, 'the page is told once, whole');
  await el.querySelector('[data-act="save"]').onclick();
  assert.doesNotMatch(said[2], /saved that way/);
});

test('a saved project that the browser cannot read keeps the browser\'s own reason beside the download (#1093)', async (t) => {
  const store = createProjectStore(createMemoryFS());
  await store.save({ font: createSampleFont() });
  // With no worker the store runs on the page, and its errors arrive as they are: a DOMException's message cannot be set.
  const failed = /** @type {any[]} */ ([]), said = /** @type {string[]} */ ([]), el = fakeElement(), list = el.querySelector('[data-act="projects"]');
  globals(t, { window: new EventTarget(), document: Object.assign(new EventTarget(), { documentElement: fakeElement() }), Worker: workerOf(store) });
  const row = { dataset: { project: '' }, textContent: 'Stemma Test', onclick: async () => {} };
  list.querySelectorAll = (/** @type {string} */ sel) => (sel === '[data-project]' ? [row] : []);
  const session = createSession({ font: createSampleFont(), glyph: 'n' });
  const menu = mountFileControls({ session, el, onStatus: (m) => said.push(m), onFailed: (f) => failed.push(f) });
  t.after(() => menu.dispose());
  const settled = async () => { for (let i = 0; i < 50; i++) await new Promise((done) => setImmediate(done)); };
  await settled();
  row.dataset.project = 'some-project';
  t.mock.method(session.tools, 'project', async () => { throw new DOMException('The file could not be read.', 'NotReadableError'); });
  await row.onclick(); await settled();
  const reason = 'The file could not be read. Open… in the Stemma menu now has Download Stemma Test, which hands over its files as they are';
  assert.equal(said.at(-1), reason);
  assert.deepEqual([failed[0].error.message, failed[0].error.name, failed[0].error.cause.name], [reason, 'NotReadableError', 'NotReadableError']);
});

test('the Open window stays until the font it opens has landed, takes no second click meanwhile, and asks before unsaved changes go', async (t) => {
  const store = createProjectStore(createMemoryFS());
  await store.save({ font: createSampleFont() });
  const asked = /** @type {string[]} */ ([]);
  let yes = false;
  globals(t, { window: Object.assign(new EventTarget(), { confirm: (/** @type {string} */ m) => { asked.push(m); return yes; } }), document: Object.assign(new EventTarget(), { documentElement: fakeElement() }), Worker: workerOf(store) });
  t.mock.method(console, 'info', () => {});
  const el = fakeElement(), list = el.querySelector('[data-act="projects"]'), dialog = el.querySelector('[data-act="open-dialog"]'), close = el.querySelector('[data-act="open-close"]');
  const heard = /** @type {Record<string, (e: any) => void>} */ ({}), row = { dataset: { project: 'other' }, textContent: 'Other', onclick: () => {} };
  Object.assign(dialog, { open: false, showModal() { this.open = true; }, close() { this.open = false; }, addEventListener(/** @type {string} */ type, /** @type {any} */ fn) { heard[type] = fn; }, contains: (/** @type {any} */ n) => n === row });
  el.querySelector('[data-menu="app"] > summary').focus = () => {};
  /** Whether the window keeps an event from the browser. @param {string} type @param {Record<string, any>} [with_] */
  const stopped = (type, with_ = {}) => { let was = false; heard[type]({ target: { closest: () => null }, stopPropagation() {}, preventDefault() { was = true; }, ...with_ }); return was; };
  list.querySelectorAll = (/** @type {string} */ sel) => (sel === '[data-project]' ? [row] : []);
  const session = createSession({ font: createSampleFont(), glyph: 'n' });
  const menu = mountFileControls({ session, el });
  t.after(() => menu.dispose());
  const settled = async () => { for (let i = 0; i < 50; i++) await new Promise((done) => setImmediate(done)); };
  await settled();
  /** @type {{ resolve: (r: any) => void, reject: (e: Error) => void }[]} */
  const waiting = [];
  t.mock.method(session.tools, 'project', () => new Promise((resolve, reject) => { waiting.push({ resolve, reject }); }));
  session.tools.edit([{ op: 'setFamilyName', args: { familyName: 'Mine' } }], { why: 'an unsaved change' });

  el.querySelector('[data-act="show-open"]').onclick(); await settled();
  row.onclick(); await settled();
  assert.deepEqual([asked.length, waiting.length], [1, 0], 'a no to the question opens nothing');
  yes = true;
  row.onclick(); await settled();
  /** Whether a key is kept from the browser, and from the page's own shortcuts. @param {string} key @param {any} target */
  const pressed = (key, target) => {
    let reached = false;
    const e = Object.assign(new Event('keydown', { cancelable: true }), { key }), page = () => { reached = true; };
    Object.defineProperty(e, 'target', { value: target });
    window.addEventListener('keydown', page);
    window.dispatchEvent(e);
    window.removeEventListener('keydown', page);
    return [e.defaultPrevented, !reached];
  };
  const held = () => [dialog.open, close.disabled, stopped('cancel'), pressed('Escape', row)[0], stopped('click')];
  assert.equal(waiting.length, 1);
  assert.deepEqual(held(), [true, true, true, true, true]);
  assert.equal(el.querySelector('[data-act="open-said"]').textContent, 'Opening…');
  assert.deepEqual([pressed('Escape', {}), pressed('k', {}), pressed('k', row)], [[true, true], [false, true], [false, false]], 'with the focus on the page no key reaches it');
  dialog.open = false; heard.close({});
  assert.ok(dialog.open, 'closed by the browser in another way, it is there again');
  menu.save(); await settled();
  waiting.pop()?.reject(new Error('the disk is full')); await settled();
  assert.equal(el.querySelector('[data-act="open-said"]').textContent, 'Opening…', 'a save that ends meanwhile does not take the word away');
  waiting[0].reject(new Error('its files are damaged')); await settled();
  assert.deepEqual(held(), [true, false, false, false, false], 'one that fails leaves the window, which can be closed');
  assert.match(el.querySelector('[data-act="open-said"]').textContent, /^its files are damaged/);
  row.onclick(); await settled();
  waiting[1].resolve({ opened: 'Other', notes: [], problems: [] }); await settled();
  assert.deepEqual([dialog.open, close.disabled], [false, false], 'one that lands closes it');
  heard.close({});
  assert.ok(!dialog.open, 'and it stays closed');
  assert.deepEqual([pressed('Escape', {}), pressed('k', {})], [[false, false], [false, false]]);
  assert.ok(stopped('keydown', { key: 'Enter', repeat: true }) && !stopped('keydown', { key: 'Enter' }), 'the Enter that opened the window, still held, chooses nothing');
});

test('a saved project that does not open can be downloaded as it is, and one that opens has no such row (#1093)', async (t) => {
  const fs = createMemoryFS(), store = createProjectStore(fs);
  const { projectId } = await store.save({ font: createSampleFont() });
  const glif = (await fs.list()).find((/** @type {string} */ p) => p.endsWith('/glyphs/n.glif')) ?? '';
  const damaged = new TextDecoder().decode(await fs.read(glif)).repeat(2);
  await fs.write(glif, damaged);
  globals(t, { window: new EventTarget(), document: Object.assign(new EventTarget(), { documentElement: fakeElement(), createElement: () => ({ click() { files.push(this); } }) }), Worker: workerOf(store) });
  t.mock.method(console, 'info', () => {});
  const files = /** @type {any[]} */ ([]), failed = /** @type {any[]} */ ([]), said = /** @type {string[]} */ ([]), blobs = /** @type {Blob[]} */ ([]);
  t.mock.method(URL, 'createObjectURL', (/** @type {Blob} */ b) => { blobs.push(b); return 'blob:x'; });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const el = fakeElement(), list = el.querySelector('[data-act="projects"]');
  // The rows are only text here, so make a button of each.
  const rows = () => [...list.innerHTML.matchAll(/data-(project|download)="([^"]*)"[^>]*>([^<]*)</g)].map(([, kind, id, textContent]) => ({ dataset: { [kind]: id }, textContent }));
  let made = /** @type {any[]} */ ([]);
  list.querySelectorAll = (/** @type {string} */ sel) => { if (sel === '[data-project]') made = rows(); return made.filter((b) => sel.slice(6, -1) in b.dataset); };
  const settled = async () => { for (let i = 0; i < 50; i++) await new Promise((done) => setImmediate(done)); };
  const menu = mountFileControls({ session: createSession({ font: createSampleFont(), glyph: 'n' }), el, onStatus: (m) => said.push(m), onFailed: (f) => failed.push(f) });
  t.after(() => menu.dispose());
  await settled();
  assert.deepEqual(made.map((b) => b.textContent), ['Stemma Test'], 'nothing to download before an open fails');
  await made[0].onclick(); await settled();
  assert.match(failed[0].error.message, /n\.glif: holds more than one glyph.*as it is\. Open… in the Stemma menu now has Download Stemma Test, which/);
  assert.deepEqual(made.map((b) => b.textContent), ['Stemma Test', 'Download Stemma Test']);
  await made[1].onclick(); await settled();
  assert.equal(said.at(-1), 'Downloaded StemmaTest.stemma.zip');
  const tree = await unzipTree(new Uint8Array(await blobs[0].arrayBuffer()));
  assert.equal(new TextDecoder().decode([...tree].find(([p]) => p.endsWith('/glyphs/n.glif') && glif.endsWith(p))?.[1]), damaged, 'the file as it was');
  // A download that fails goes to Problems with its reason (#1090).
  const request = store.request;
  store.request = async (/** @type {string} */ method, /** @type {any} */ args) => { if (method === 'exportZip') throw new Error('The files are too large for one zip'); return request(method, args); };
  await made[1].onclick(); await settled();
  store.request = request;
  assert.equal(failed.length, 2);
  assert.deepEqual([failed[1].action, failed[1].file, failed[1].error.message], ['export', 'Stemma Test (.stemma.zip)', 'The files are too large for one zip']);
  await fs.write(glif, damaged.slice(0, damaged.length / 2));
  await made[0].onclick(); await settled();
  assert.deepEqual(made.map((b) => b.textContent), ['Stemma Test (open)'], 'it opens again, and the row goes');
});

test('the Export window\'s check box packs the chosen font for a website, and counts for a font format alone (#1197)', async (t) => {
  const store = createProjectStore(createMemoryFS());
  const names = /** @type {string[]} */ ([]), blobs = /** @type {Blob[]} */ ([]), failed = /** @type {any[]} */ ([]);
  globals(t, { window: new EventTarget(), document: Object.assign(new EventTarget(), { documentElement: fakeElement(), createElement: () => ({ click() { names.push(this.download); } }) }), Worker: workerOf(store) });
  t.mock.method(URL, 'createObjectURL', (/** @type {Blob} */ b) => { blobs.push(b); return 'blob:x'; });
  t.mock.method(URL, 'revokeObjectURL', () => {});
  const el = fakeElement(), choice = el.querySelector('[data-act="export-dialog"]').querySelector('[name="stemma-format"]:checked'), web = el.querySelector('[data-act="export-web"]');
  const session = createSession({ font: createSampleFont(), glyph: 'n' });
  const menu = mountFileControls({ session, el, onFailed: (f) => failed.push(f) });
  t.after(() => menu.dispose());
  /** Choose a format, and export it. @param {string} format */
  const exported = async (format) => {
    choice.value = format;
    el.querySelector('[data-act="formats"]').onchange();
    const usable = !web.disabled, at = names.length;
    el.querySelector('[data-act="export-form"]').onsubmit({ preventDefault() {} });
    for (let i = 0; i < 2000 && names.length === at && !failed.length; i++) await new Promise((done) => setTimeout(done, 5));
    assert.deepEqual(failed, []);
    return [usable, names.at(-1), Buffer.from(await blobs[blobs.length - 1].slice(0, 4).arrayBuffer()).toString('latin1')];
  };
  assert.deepEqual(await exported('variable'), [true, 'StemmaTest-VF.ttf', '\0\x01\0\0']);
  web.checked = true;
  assert.deepEqual(await exported('variable'), [true, 'StemmaTest-VF.woff2', 'wOF2']);
  assert.deepEqual(await exported('ufo'), [false, 'StemmaTest-ufo.zip', 'PK\x03\x04'], 'a check left on does not count for the sources');
  assert.deepEqual(await exported('variable-otf'), [true, 'StemmaTest-VF.woff2', 'wOF2'], 'and is there again for a font');
  // The same request as a typed line gives the same font.
  const { bytes } = await store.exportFile({ projectId: menu.files.projectId, format: 'variable-otf', options: { woff2: true } });
  const { unpackWoff2 } = await import('../src/export/woff2.js');
  assert.equal((await unpackWoff2(new Uint8Array(await blobs[blobs.length - 1].arrayBuffer()))).length, (await unpackWoff2(bytes)).length);
});

test('the Open window writes a project\'s id as text, never as markup (#1322)', async (t) => {
  // A project that an earlier version saved under the id in a file made by hand: the id is the name of its folder.
  const bad = '"><img src=x onerror=alert(1)>', rootFS = createMemoryFS(), store = createProjectStore(rootFS);
  const { projectId } = await store.save({ font: createSampleFont() });
  for (const p of await rootFS.list()) await rootFS.rename(p, p.replace(projectId, bad));
  globals(t, { window: new EventTarget(), document: Object.assign(new EventTarget(), { documentElement: fakeElement() }), Worker: workerOf(store) });
  const el = fakeElement(), list = el.querySelector('[data-act="projects"]'), row = { dataset: { project: bad }, textContent: 'Stemma Test', onclick: async () => {} };
  list.querySelectorAll = (/** @type {string} */ sel) => (sel === '[data-project]' ? [row] : []);
  const session = createSession({ font: createSampleFont(), glyph: 'n' });
  const menu = mountFileControls({ session, el, onFailed: () => {} });
  t.after(() => menu.dispose());
  const settled = async () => { for (let i = 0; i < 50; i++) await new Promise((done) => setImmediate(done)); };
  await settled();
  t.mock.method(session.tools, 'project', async () => { throw new Error('no'); }); // a refused open adds the Download row
  await row.onclick(); await settled();
  for (const at of ['project', 'delete', 'download']) assert.ok(list.innerHTML.includes(`data-${at}="&quot;&gt;&lt;img src=x onerror=alert(1)&gt;"`), at);
  assert.doesNotMatch(list.innerHTML, /<img/);
});

test('a file that would put away work saved here is asked about, by every button: Cancel changes nothing, Replace opens it, Keep both leaves the one here (#1349)', async (t) => {
  const store = createProjectStore(createMemoryFS()), { projectId } = await store.save({ font: createSampleFont() });
  const { bytes } = await store.exportZip({ projectId }), f = { name: 'Exp.stemma.zip', arrayBuffer: async () => bytes.slice().buffer };
  const picked = [...await unzipTree(bytes)].map(([p, d]) => ({ name: p, webkitRelativePath: `fonts/${p}`, arrayBuffer: async () => d.slice().buffer }));
  const asked = /** @type {string[]} */ ([]), said = /** @type {string[]} */ ([]), failed = /** @type {any[]} */ ([]);
  let answer = () => 'place-replace';
  /** @type {Promise<any> | null} */
  let other = null; // what another tab does, which every later request waits for
  const folder = Object.assign(dirHandle(), { name: 'Exp.stemma' }), disk = createDirectoryFS(folder);
  for (const [p, d] of await unzipTree(bytes)) await disk.write(p.slice(p.indexOf('/') + 1), d);
  globals(t, { window: Object.assign(new EventTarget(), { showDirectoryPicker: async () => folder }), document: Object.assign(new EventTarget(), { documentElement: fakeElement() }), Worker: workerOf({ request: async (/** @type {any[]} */ ...a) => { await other; return (/** @type {any} */ (store)).request(...a); } }) });
  t.mock.method(console, 'info', () => {});
  const el = fakeElement(), session = createSession({ font: createSampleFont(), glyph: 'n' });
  /** The window that asks: as it shows, the button that `answer` names is pressed, or with none a browser closes it. */
  const by = (/** @type {string} */ act) => el.querySelector(`[data-act="${act}"]`);
  let focused = '', wait = async () => {};
  for (const act of ['place-both', 'place-replace', 'place-cancel']) by(act).focus = () => { focused = act; };
  Object.assign(by('place-dialog'), {
    showModal() { asked.push(by('place-said').innerHTML); this.open = true; const act = answer(); wait().then(() => (act ? by(act).onclick() : this.close())); },
    close() { this.open = false; this.onclose(); },
  });
  const menu = mountFileControls({ session, el, onStatus: (m) => said.push(m), onFailed: (x) => failed.push(x) });
  t.after(() => menu.dispose());
  const width = () => /** @type {any} */ (session.font).glyphs.n.layers['m-light'].width;
  const pick = (/** @type {string} */ act) => el.querySelector(`[data-act="${act}"]`).onchange({ target: { files: act === 'dir-input' ? picked : [f], value: 'x' } });
  await pick('zip-input');
  assert.deepEqual([asked, width()], [[], 560], 'the same files: no question');
  for (const act of ['zip-input', 'glyphs-input', 'dir-input']) {
    await runCommand(session, 'edit setWidth width=640 --glyph n');
    await el.querySelector('[data-act="save"]').onclick();
    await runCommand(session, 'edit setWidth width=650 --glyph n');
    const { font } = session;
    for (const no of ['place-cancel', '']) {
      asked.length = 0; answer = () => no;
      await pick(act);
      assert.deepEqual([asked.length, focused, by('place-both').hidden], [1, 'place-both', false], act);
    }
    assert.match(asked[0], act === 'dir-input' ? /is not the same as the one in fonts\. / : /^<p>The Stemma Test in this browser is not the same as the one in Exp\.stemma\.zip\. 1 glyph and \d+ other files differ\./);
    assert.ok(session.font === font && width() === 650, act);
    assert.equal(said.at(-1), 'Not opened. Stemma Test in this browser is as it was.');
    assert.deepEqual(failed, [], 'Cancel is no problem to report');
    // Another tab saves while the question is on screen: it comes again.
    asked.length = 0;
    answer = () => { if (asked.length === 1) other = store.load({ projectId }).then((/** @type {any} */ r) => store.save({ font: { ...r.font, familyName: `Mine ${act}` } })); return 'place-replace'; };
    await pick(act);
    assert.deepEqual([asked.length, width()], [2, 560], act);
  }
  await runCommand(session, 'edit setWidth width=640 --glyph n');
  await by('save').onclick();
  answer = () => 'place-both';
  for (const [act, count] of /** @type {const} */ ([['zip-input', 2], ['dir-input', 3]])) {
    await pick(act);
    assert.match(said.at(-1) ?? '', /^Opened Stemma Test from .* · the project that was here is as it was, and Open… lists both/, act);
    assert.deepEqual([width(), (await store.list()).length], [560, count], act);
    assert.equal((await store.load({ projectId })).font.glyphs.n.layers['m-light'].width, 640, act);
  }
  // Two opens that both have to ask: the questions come one after the other, and both end.
  answer = () => 'place-cancel'; asked.length = 0;
  const settled = async () => { for (let i = 0; i < 300; i++) await new Promise((done) => setImmediate(done)); };
  wait = settled; // long enough for the second to come to its question
  await Promise.all([pick('zip-input'), pick('dir-input')]);
  wait = async () => {};
  assert.deepEqual(asked.map((m) => /the one in (fonts|Exp\.stemma\.zip)\. /.exec(m)?.[1]).sort(), ['Exp.stemma.zip', 'fonts']);
  // What the agent changes while the window waits is asked about before it goes.
  const discards = /** @type {string[]} */ ([]), confirm = (/** @type {string} */ m) => { discards.push(m); return false; };
  Object.assign(window, { confirm });
  await runCommand(session, 'edit setWidth width=641 --glyph n'); // unsaved before too, which the person was asked about before the pick
  answer = () => { session.tools.edit([{ op: 'setWidth', args: { width: 777 } }], { why: 'meanwhile', glyph: 'n' }); return 'place-both'; };
  await pick('zip-input');
  assert.match(discards.join(), /^Open another font\? Changes since the last save will be lost\.$/);
  assert.deepEqual([width(), (await store.list()).length, said.at(-1)], [777, 3, 'Not opened. Stemma Test in this browser is as it was.']);
  await by('save').onclick();
  // So is what makes the project unsaved with the font as it was, such as a reference.
  let unsaved = false; discards.length = 0;
  t.mock.method(menu.files, 'dirty', () => unsaved);
  answer = () => { unsaved = true; return 'place-both'; };
  await pick('zip-input');
  assert.deepEqual([discards.length, (await store.list()).length], [1, 3]);
  t.mock.restoreAll();
  t.mock.method(console, 'info', () => {});
  // A folder that would stay linked has no Keep both, and the focus is on Cancel.
  answer = () => 'place-cancel'; asked.length = 0;
  await by('open-folder').onclick();
  assert.deepEqual([asked.length, focused, by('place-both').hidden], [1, 'place-cancel', true]);
  assert.match(asked[0], /<p>A linked folder has no Keep both: /);
  assert.equal((await store.list()).length, 3);
});
