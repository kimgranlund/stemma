// The skill for agents outside the app (docs/check-font/SKILL.md): every command it gives is run as it is
// written, with one shell, on a font it did not make, so a flag or an answer that changes here fails a test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir } from './support/tempDirs.js';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const text = await readFile(join(REPO, 'docs/check-font/SKILL.md'), 'utf8');
/** The lines of the skill's shell blocks, in order; the clone is not run. */
const LINES = [...text.matchAll(/```sh\n([\s\S]*?)```/g)].flatMap((m) => m[1].trim().split('\n'));

/** A folder as the skill leaves it after the clone, with a font beside it. @param {string} font a path in test/fixtures @param {string} name */
async function bench(font, name) {
  const dir = await tempDir('stemma-outside-');
  await symlink(REPO, join(dir, 'stemma'));
  await cp(join(REPO, 'test/fixtures', font), join(dir, name), { recursive: true });
  return { dir, run: (/** @type {string} */ line) => spawnSync('/bin/sh', ['-c', line.replaceAll('FONT', name).replaceAll('GLYPH', 'O').replaceAll('CODE', 'handleTriangle')], { cwd: dir, encoding: 'utf8', input: '' }) };
}

/** Each file of a folder and its bytes. @param {string} dir */
async function bytes(dir) {
  const files = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).sort();
  return Promise.all(files.map(async (f) => [f, await readFile(f, 'base64')]));
}

test('every command of the skill for outside agents runs as it is written, and the font stays as it was', async () => {
  assert.match(LINES[0], /^git clone --depth 1 https:\/\/github\.com\/kimgranlund\/stemma\.git stemma$/);
  const { dir, run } = await bench('export', 'Exp');
  const before = await bytes(join(dir, 'Exp'));
  /** @type {Map<string, string>} */
  const out = new Map();
  for (const line of LINES.slice(1)) {
    const r = run(line);
    assert.equal(r.status, 0, `${line}\n${r.stderr}`);
    out.set(line, r.stdout);
  }
  const of = (/** @type {string} */ part) => /** @type {string} */ ([...out].find(([line]) => line.includes(part))?.[1]);
  const { result } = JSON.parse(await readFile(join(dir, 'work/check.json'), 'utf8'));
  assert.deepEqual([result.glyphs, result.warnings.length > 0], [12, true]);
  assert.deepEqual(Object.keys(result.warnings[0]).sort(), ['code', 'glyph', 'master', 'message']);
  assert.match(of('node -e'), /^12 glyphs checked\nhandleTriangle \d+ in Black, BlackCondensed: 1 glyphs, O$/m, 'the count names each kind, how many, the masters and the glyphs');
  assert.match(of('man CODE'), /"definition"/);
  assert.match(of('man addExtremes'), /"masters": "all"/);
  assert.match(of('-e status'), /"id": "\$p1"/, 'the proposal is there in the next command');
  const accepts = [...out].filter(([line]) => line.includes('accept $p1')).map(([, said]) => said);
  assert.deepEqual([accepts.length, ...accepts.map((said) => said.includes('"saved"'))], [2, false, true], 'tried without a save, and still open to be accepted');
  assert.deepEqual(await readdir(join(dir, 'work/out')), ['Exp-ufo.zip']);
  assert.deepEqual(await bytes(join(dir, 'Exp')), before);
});

test('what the skill says of exit codes, of a second --from and of a proposal that was not saved holds', async () => {
  const { dir, run } = await bench('export', 'Exp');
  await writeFile(join(dir, 'Font.ttf'), 'no font');
  const ttf = run('node stemma/bin/stemma.mjs triage Font.ttf');
  assert.equal(ttf.status, 2);
  assert.match(ttf.stderr, /give a UFO.*\.otf font/);
  const from = LINES.find((l) => l.includes('--from'));
  assert.ok(from);
  assert.equal(run(`mkdir -p work && ${from}`).status, 0);
  assert.equal(run(from).status, 2);
  const propose = LINES.find((l) => l.includes('--propose'));
  assert.ok(propose?.endsWith(' -e save'));
  assert.equal(run(propose.slice(0, -' -e save'.length)).status, 0);
  assert.match(run('node stemma/bin/stemma.mjs work/font.stemma -e status').stdout, /"proposals": \[\]/);
  const glif = join(dir, 'Exp/Exp-Regular.ufo/glyphs/contents.plist');
  await writeFile(glif, '<<<<<<< HEAD');
  assert.equal(run('node stemma/bin/stemma.mjs triage Exp').status, 1);
});
