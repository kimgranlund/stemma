// What an export from the shell, an MCP client or CI may write over on disk (#1333, bin/exportFile.mjs): never the font
// the project was made from, and in a source format only what an export of this project wrote.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, copyFile, link, mkdir, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openHost } from '../bin/host.mjs';
import { tempDir } from './support/tempDirs.js';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const BIN = join(REPO, 'bin/stemma.mjs');
const LIST = 'P.stemma/cache/exported.json';

/** A folder with the test font Brackets.glyphs, and the binary run in it. */
async function bench() {
  const dir = await tempDir('stemma-over-');
  await copyFile(join(REPO, 'test/fixtures/glyphs/Brackets.glyphs'), join(dir, 'Brackets.glyphs'));
  const run = (/** @type {string[]} */ ...args) => spawnSync(process.execPath, [BIN, ...args], { cwd: dir, encoding: 'utf8', input: '' });
  const read = (/** @type {string} */ p) => readFile(join(dir, p));
  return { dir, run, read, font: await read('Brackets.glyphs') };
}
/** A project made from the font, in a folder beside it. */
async function project() {
  const b = await bench();
  assert.equal(b.run('P.stemma', '--from', 'Brackets.glyphs', '-e', 'check all').status, 0);
  return b;
}
const MADE_FROM = /Brackets\.glyphs is already in .*, and it is the font this project was made from, or is in its place, so nothing was written over\. Give another folder \(--out,/;
const NOT_OURS = /is already in .*, and the project has no record of writing it as it is now/;
const wide = (/** @type {number} */ n) => `edit setWidth width=${n} --glyph A`;

test('an export does not replace the font the project was made from, in the same run or later, as it was or edited since (#1333)', async () => {
  const { dir, run, read, font } = await bench();
  const first = run('P.stemma', '--from', 'Brackets.glyphs', '--out', '.', '-e', 'export glyphs');
  assert.equal(first.status, 1);
  assert.match(first.stderr + first.stdout, MADE_FROM);
  assert.doesNotMatch(first.stderr, /wrote /);
  assert.deepEqual(await read('Brackets.glyphs'), font);
  assert.match(run('P.stemma', '-e', 'export glyphs').stderr, MADE_FROM, 'no --out is the folder it runs in');
  await writeFile(join(dir, 'Brackets.glyphs'), `${font}\n`);
  assert.match(run('P.stemma', '-e', 'export glyphs').stderr, MADE_FROM);
  assert.equal(String(await read('Brackets.glyphs')), `${font}\n`);
  await rename(join(dir, 'Brackets.glyphs'), join(dir, 'mine.glyphs'));
  assert.equal(run('P.stemma', '-e', 'export glyphs').status, 0, 'moved away, its place is free');
});

test('the original is known without the list, by the record of its import, and through a link', async () => {
  const { dir, run, read, font } = await project();
  await mkdir(join(dir, 'out'));
  await symlink('../Brackets.glyphs', join(dir, 'out/Brackets.glyphs'));
  await writeFile(join(dir, 'Brackets.glyphs'), `${font}\n`);
  assert.match(run('P.stemma', '--out', 'out', '-e', 'export glyphs').stderr, MADE_FROM, 'edited since, and met through a link');
  await writeFile(join(dir, 'Brackets.glyphs'), font);
  await rm(join(dir, 'P.stemma/cache'), { recursive: true });
  assert.match(run('P.stemma', '-e', 'export glyphs').stderr, MADE_FROM);
  assert.match(run('P.stemma', '--out', 'out', '-e', 'export glyphs').stderr, MADE_FROM);
  assert.deepEqual(await read('Brackets.glyphs'), font);
});

test('an export replaces what an earlier export of the project wrote, in the same run and the next, also after an edit', async () => {
  const { run, read } = await project();
  const out = ['P.stemma', '--out', 'out'];
  assert.equal(run(...out, '-e', 'export glyphs', '-e', wide(700), '-e', 'export glyphs', '-e', 'export ufo', '-e', 'export zip', '-e', 'export glyphspackage').status, 0);
  const one = await read('out/Brackets.glyphs');
  const again = run(...out, '-e', wide(800), '-e', 'export glyphs', '-e', 'export ufo', '-e', 'export zip', '-e', 'export glyphspackage');
  assert.equal(again.status, 0, again.stderr);
  assert.notDeepEqual(await read('out/Brackets.glyphs'), one);
  const says = JSON.parse(String(await read(LIST)));
  assert.deepEqual(Object.keys(says), ['version', 'digests', 'from']);
  assert.doesNotMatch(JSON.stringify(says), /Brackets|\//, 'no name and no path');
});

test('an exported file that somebody changed since is kept, and so is one of another project or one no list knows', async () => {
  const { dir, run, read } = await project();
  const go = () => run('P.stemma', '--out', 'out', '-e', 'export glyphs');
  assert.equal(go().status, 0);
  const ours = await read('out/Brackets.glyphs');
  assert.equal(run('P.stemma', '-e', wide(690), '-e', 'save').status, 0); // so that no later export has the same bytes
  await writeFile(join(dir, 'out/Brackets.glyphs'), `${ours}\n`);
  const no = go();
  assert.equal(no.status, 1);
  assert.match(no.stderr, NOT_OURS);
  assert.equal(String(await read('out/Brackets.glyphs')), `${ours}\n`);

  assert.equal(run('Q.stemma', '--from', 'Brackets.glyphs', '--out', 'other', '-e', wide(900), '-e', 'export glyphs').status, 0);
  assert.match(run('P.stemma', '--out', 'other', '-e', 'export glyphs').stderr, NOT_OURS);

  await writeFile(join(dir, 'out/Brackets.glyphs'), ours);
  for (const broken of ['{', '[]', 'null', '{"digests":{"length":1}}', '{"digests":[1,"x"],"from":3}']) {
    await writeFile(join(dir, LIST), broken);
    assert.match(go().stderr, NOT_OURS, broken);
  }
  await rm(join(dir, LIST));
  assert.match(go().stderr, NOT_OURS);
  assert.deepEqual(await read('out/Brackets.glyphs'), ours);
  await rename(join(dir, 'out/Brackets.glyphs'), join(dir, 'out/old.glyphs'));
  assert.equal(go().status, 0);
  assert.equal(go().status, 0);
});

test('where the list cannot be written the export goes ahead, and the next one over it is refused', async () => {
  const { dir, run } = await project();
  await rm(join(dir, LIST));
  await mkdir(join(dir, LIST)); // a folder of that name refuses the write for everybody, root too
  const go = () => run('P.stemma', '--out', 'out', '-e', 'export glyphs');
  assert.equal(run('P.stemma', '--out', 'out', '-e', 'export glyphs', '-e', wide(700), '-e', 'export glyphs').status, 0, 'what the run itself wrote it knows');
  assert.match(run('P.stemma', '--out', 'out', '-e', wide(720), '-e', 'export glyphs').stderr, NOT_OURS);
});

test('a refused accept leaves the export open, and it goes through when the file is out of the way', async () => {
  const { dir, read, font } = await project();
  const host = await openHost({ folder: join(dir, 'P.stemma'), caller: 'shell', out: dir });
  await host.run('export glyphs --propose');
  const [id] = host.session.state.exports.keys();
  await assert.rejects(async () => host.run(`accept ${id}`), MADE_FROM);
  assert.ok(host.session.state.exports.has(id));
  assert.deepEqual([host.exported, await read('Brackets.glyphs')], [[], font]);
  await rename(join(dir, 'Brackets.glyphs'), join(dir, 'mine.glyphs'));
  await host.run(`accept ${id}`);
  assert.equal(host.session.state.exports.has(id), false);
  assert.deepEqual(host.exported, [join(dir, 'Brackets.glyphs')]);
});

test('a folder of builds is filled again, a zip of fonts too, and only the font the project was made from stays', async () => {
  const { dir, run, read } = await project();
  await mkdir(join(dir, 'dist'));
  const out = ['P.stemma', '--out', 'dist'];
  assert.equal(run(...out, '-e', 'export otf').status, 0);
  const [name] = await readdir(join(dir, 'dist'));
  assert.match(name, /\.(zip|otf)$/);
  for (const format of ['otf', 'ttf', 'variable', 'variable-otf']) {
    assert.equal(run('P.stemma', '--out', format, '-e', `export ${format}`).status, 0);
    const [built] = await readdir(join(dir, format));
    await writeFile(join(dir, format, built), 'built by something else');
    assert.equal(run('P.stemma', '--out', format, '-e', `export ${format}`).status, 0, format);
    assert.notEqual(String(await read(`${format}/${built}`)), 'built by something else');
  }

  assert.equal(run(...out, '-e', 'export otf --only Thin').status, 0);
  const single = (await readdir(join(dir, 'dist'))).find((f) => f.endsWith('.otf'));
  assert.ok(single);
  await mkdir(join(dir, 'home'));
  await copyFile(join(dir, 'dist', single), join(dir, 'home/source.otf'));
  assert.equal(run('O.stemma', '--from', 'home/source.otf', '--out', 'fresh', '-e', 'export otf').status, 0);
  const built = await readdir(join(dir, 'fresh'));
  assert.equal(run('O.stemma', '--out', 'fresh', '-e', 'export otf').status, 0);
  await writeFile(join(dir, 'home', built[0]), 'built by something else');
  assert.equal(run('O.stemma', '--out', 'home', '-e', 'export otf').status, 0, 'a font beside the original is no original');
  await rename(join(dir, 'home/source.otf'), join(dir, 'home', built[0]));
  const source = await read(`home/${built[0]}`);
  for (const ci of [[], ['--ci']]) assert.match(run('O.stemma', ...ci, '--out', 'home', '-e', 'export otf').stderr, /it is the font this project was made from, or is in its place/);
  assert.deepEqual(await read(`home/${built[0]}`), source);
  assert.equal(run('S.stemma', '--from', `home/${built[0]}`, '-e', 'check all').status, 0);
  await rename(join(dir, 'home', built[0]), join(dir, 'home/original.otf'));
  for (const n of [700, 710]) assert.equal(run('S.stemma', '--out', 'home', '-e', `edit setWidth width=${n} --glyph A`, '-e', 'export otf').status, 0, 'moved away, its place takes builds again and again');
});

test('a CI run keeps the original too, fills its own folder again, and writes no list', async () => {
  const { dir, run, read, font } = await project();
  await rename(join(dir, 'Brackets.glyphs'), join(dir, 'aside'));
  assert.equal(run('P.stemma', '-e', 'export glyphs').status, 0);
  assert.equal(run('P.stemma', '-e', wide(690), '-e', 'save').status, 0);
  assert.equal(run('P.stemma', '--ci', '-e', 'export glyphs').status, 0, 'CI knows what the shell wrote where the original was');
  await rename(join(dir, 'aside'), join(dir, 'Brackets.glyphs'));
  const list = await read(LIST);
  assert.match(run('P.stemma', '--ci', '--out', '.', '-e', 'export glyphs').stderr, MADE_FROM);
  assert.deepEqual(await read('Brackets.glyphs'), font);
  for (let i = 0; i < 2; i++) assert.equal(run('P.stemma', '--ci', '--out', 'dist', '-e', 'export glyphs', '-e', 'export otf').status, 0);
  assert.deepEqual(await read(LIST), list);

  await mkdir(join(dir, 'P.stemma/eval/cases'), { recursive: true });
  for (const id of ['one', 'two']) await writeFile(join(dir, `P.stemma/eval/cases/${id}.json`), JSON.stringify({ id, calls: ['export glyphs'], expect: [{ result: 'format', equals: 'glyphs' }] }));
  for (let i = 0; i < 2; i++) { const r = run('eval', 'P.stemma', '--out', 'evals'); assert.equal(r.status, 0, r.stdout + r.stderr); }
  assert.deepEqual(await read(LIST), list);
});

test('an unedited export has the bytes of its source, and the source stays all the same', async () => {
  const { dir, run, read } = await project();
  assert.equal(run('P.stemma', '--out', 'theirs', '-e', 'export zip', '-e', 'export ufo').status, 0);
  for (const name of await readdir(join(dir, 'theirs'))) {
    const format = name.endsWith('.stemma.zip') ? 'zip' : 'ufo';
    const source = await read(`theirs/${name}`), folder = `${format}.stemma`;
    assert.equal(run(folder, '--from', `theirs/${name}`, '--out', `${format}-out`, '-e', `export ${format}`).status, 0);
    assert.deepEqual(await read(`${format}-out/${name}`), source, `${format}: the case this test is about`);
    assert.match(run(folder, '--out', 'theirs', '-e', wide(700), '-e', `export ${format}`).stderr, /it is the font this project was made from, or is in its place/, format);
    assert.deepEqual(await read(`theirs/${name}`), source);
    assert.equal(run(folder, '--out', `${format}-out`, '-e', wide(710), '-e', `export ${format}`).status, 0, 'its own copy it replaces');
  }
});

test('the source is known by its bytes where it was moved to, and what is exported to the place it left can be replaced', async () => {
  const { dir, run, read } = await project();
  assert.equal(run('P.stemma', '--out', 'theirs', '-e', 'export zip').status, 0);
  const [zip] = await readdir(join(dir, 'theirs')), source = await read(`theirs/${zip}`);
  const go = (/** @type {string} */ out, /** @type {string[]} */ ...lines) => run('Z.stemma', '--out', out, ...lines.flatMap((l) => ['-e', l]), '-e', 'export zip');
  assert.equal(run('Z.stemma', '--from', `theirs/${zip}`, '--out', 'dist', '-e', 'export zip').status, 0);
  assert.deepEqual(await read(`dist/${zip}`), source, 'the case this test is about');
  await mkdir(join(dir, 'archive'));
  await rename(join(dir, 'theirs', zip), join(dir, 'archive', zip));
  assert.equal(run('Z.stemma', '--out', 'archive', '-e', 'export zip').status, 0, 'the same bytes: nothing to write, and that does not make the file ours');
  assert.match(go('archive', wide(700)).stderr, /it is the font this project was made from/);
  assert.match(run('Z.stemma', '--ci', '--out', 'archive', '-e', 'export zip').stderr, /it is the font this project was made from/);
  assert.deepEqual(await read(`archive/${zip}`), source);
  assert.equal(run('Y.stemma', '--from', `archive/${zip}`, '-e', 'check all').status, 0);
  await rename(join(dir, 'archive', zip), join(dir, 'archive/original.zip'));
  for (const lines of [[], [], ['-e', wide(710)], []]) assert.equal(run('Y.stemma', '--out', 'archive', ...lines, '-e', 'export zip').status, 0, 'as the refusal advises');
  assert.deepEqual(await read('archive/original.zip'), source);
});

test('a folder that holds the project, its source and its exports can be moved', async () => {
  const { dir, run, read, font } = await project();
  assert.equal(run('P.stemma', '--out', 'out', '-e', 'export glyphs').status, 0);
  await mkdir(join(dir, 'family'));
  for (const name of ['P.stemma', 'out', 'Brackets.glyphs']) await rename(join(dir, name), join(dir, 'family', name));
  await writeFile(join(dir, 'family/Brackets.glyphs'), `${font}\n`);
  assert.equal(run('family/P.stemma', '--out', 'family/out', '-e', wide(700), '-e', 'export glyphs').status, 0);
  assert.match(run('family/P.stemma', '--ci', '--out', 'family', '-e', 'export glyphs').stderr, MADE_FROM);
  assert.equal(String(await read('family/Brackets.glyphs')), `${font}\n`);
});

test('every source format keeps a file it did not write, and an export goes to a new file that takes the name', async () => {
  const { dir, run, read } = await project();
  for (const format of ['zip', 'ufo', 'glyphs', 'glyphspackage']) {
    assert.equal(run('P.stemma', '--out', format, '-e', `export ${format}`).status, 0);
    const [name] = await readdir(join(dir, format));
    await writeFile(join(dir, format, name), 'mine');
    assert.match(run('P.stemma', '--out', format, '-e', `export ${format}`).stderr, NOT_OURS, format);
    assert.equal(String(await read(`${format}/${name}`)), 'mine');
  }
  assert.equal(run('P.stemma', '--out', 'two', '-e', 'export glyphs').status, 0);
  const was = await read('two/Brackets.glyphs');
  await link(join(dir, 'two/Brackets.glyphs'), join(dir, 'other-name'));
  assert.equal(run('P.stemma', '--out', 'two', '-e', wide(730), '-e', 'export glyphs').status, 0);
  assert.notDeepEqual(await read('two/Brackets.glyphs'), was);
  assert.deepEqual(await read('other-name'), was);
});

test('the list holds the newest thousand source exports and no fonts', async () => {
  const { dir, run, read } = await project();
  const says = JSON.parse(String(await read(LIST)));
  const digests = Array.from({ length: 1000 }, (_, i) => `sha256:${String(i).padStart(64, '0')}`);
  await writeFile(join(dir, LIST), JSON.stringify({ ...says, digests }));
  assert.equal(run('P.stemma', '--out', 'out', '-e', 'export otf').status, 0);
  assert.deepEqual(JSON.parse(String(await read(LIST))).digests, digests);
  assert.equal(run('P.stemma', '--out', 'out', '-e', 'export glyphs').status, 0);
  const after = JSON.parse(String(await read(LIST))).digests;
  assert.deepEqual([after.length, after[0]], [1000, digests[1]]);
});

test('a zip the project was made from is known where it was moved to, in CI too, although no record names it', async () => {
  const { dir, run, read } = await project();
  assert.equal(run('P.stemma', '--out', 'given', '-e', 'export zip').status, 0);
  const [zip] = await readdir(join(dir, 'given'));
  assert.equal(run('Z.stemma', '--from', `given/${zip}`, '-e', wide(700), '-e', 'save').status, 0);
  const source = await read(`given/${zip}`);
  await mkdir(join(dir, 'moved'));
  await rename(join(dir, 'given', zip), join(dir, 'moved', zip));
  assert.match(run('Z.stemma', '--ci', '--out', 'moved', '-e', 'export zip').stderr, /it is the font this project was made from, or is in its place/);
  assert.deepEqual(await read(`moved/${zip}`), source);
});

test('a folder of the export\'s name is refused in words, and a file that may not be written stays as it is', async () => {
  const { dir, run, read } = await project();
  await mkdir(join(dir, 'out/Brackets.glyphs'), { recursive: true });
  assert.match(run('P.stemma', '--out', 'out', '-e', 'export glyphs').stderr, /Brackets\.glyphs is already in .*, and it is a folder, .* give that folder another name/);
  assert.equal(run('P.stemma', '--out', 'two', '-e', 'export glyphs').status, 0);
  assert.deepEqual(await readdir(join(dir, 'two')), ['Brackets.glyphs'], 'no unfinished file is left beside it');
  if (process.getuid?.() === 0) return; // root may write any file
  const was = await read('two/Brackets.glyphs');
  await chmod(join(dir, 'two/Brackets.glyphs'), 0o444);
  const listed = JSON.parse(String(await read(LIST))).digests.length;
  assert.equal(run('P.stemma', '--out', 'two', '-e', wide(777), '-e', 'export glyphs').status, 1);
  assert.deepEqual(await read('two/Brackets.glyphs'), was);
  assert.equal(JSON.parse(String(await read(LIST))).digests.length, listed + 1, 'the digest is there before the file');
  await chmod(join(dir, 'two/Brackets.glyphs'), 0o200);
  assert.match(run('P.stemma', '--out', 'two', '-e', 'export glyphs').stderr, /and it cannot be read, so nothing was written over/);
});

test('on a disk that takes two letter cases for one name, the original is known in either', async (t) => {
  const { dir, run, read, font } = await project();
  await rename(join(dir, 'Brackets.glyphs'), join(dir, 'x'));
  await rename(join(dir, 'x'), join(dir, 'BRACKETS.glyphs'));
  if (!existsSync(join(dir, 'Brackets.glyphs'))) return t.skip('this disk keeps the two apart');
  assert.match(run('P.stemma', '-e', 'export glyphs').stderr, MADE_FROM);
  assert.deepEqual(await read('BRACKETS.glyphs'), font);
});
