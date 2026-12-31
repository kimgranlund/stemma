// The skill for agents outside the app (docs/check-font/SKILL.md): every command it gives is run as it is
// written, with one shell, on a font it did not make, so a flag or an answer that changes here fails a test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, readFile, readdir, readlink, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkGlyph } from '../src/core/checks.js';
import { tempDir } from './support/tempDirs.js';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const text = await readFile(join(REPO, 'docs/check-font/SKILL.md'), 'utf8');
/** The lines of the skill's shell blocks, in order; the clone is not run. */
const LINES = [...text.matchAll(/```sh\n([\s\S]*?)```/g)].flatMap((m) => m[1].trim().split('\n'));

/** A folder as the skill leaves it after the clone, with a font beside it. @param {string} font a path in test/fixtures @param {string} name */
async function bench(font, name) {
  const dir = await tempDir('stemma-outside-');
  await symlink(REPO, join(dir, 'stemma'));
  await cp(join(REPO, 'test/fixtures', font), join(dir, 'given', name), { recursive: true });
  return { dir, run: (/** @type {string} */ line) => spawnSync('/bin/sh', ['-c', line.replaceAll('FONT', 'work/source').replace(/DIR work$/, 'given work').replaceAll('GLYPH', 'O').replaceAll('MASTER', 'BlackCondensed').replaceAll('CODE', 'handleTriangle')], { cwd: dir, encoding: 'utf8', input: '' }) };
}

/** The same, with the font copied by the skill's own line. @param {string} font @param {string} name */
async function copied(font, name) {
  const b = await bench(font, name);
  assert.equal(b.run(LINES[1]).status, 0);
  return b;
}

/** Each file of a folder and its bytes. @param {string} dir */
async function bytes(dir) {
  const files = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).sort();
  return Promise.all(files.map(async (f) => [f, await readFile(f, 'base64')]));
}

test('every command of the skill for outside agents runs as it is written, and the font stays as it was', async () => {
  assert.match(LINES[0], /^git clone --depth 1 https:\/\/github\.com\/kimgranlund\/stemma\.git stemma$/);
  const { dir, run } = await bench('export', "Kim's $(touch ran) font");
  const given = await bytes(join(dir, 'given'));
  /** @type {Map<string, string>} */
  const out = new Map();
  /** The copy each command is given. @type {Awaited<ReturnType<typeof bytes>> | undefined} */
  let copy;
  for (const line of LINES.slice(1)) {
    const r = run(line);
    assert.equal(r.status, 0, `${line}\n${r.stderr}`);
    out.set(line, r.stdout);
    copy ??= await bytes(join(dir, 'work/source'));
  }
  const of = (/** @type {string} */ part) => /** @type {string} */ ([...out].find(([line]) => line.includes(part))?.[1]);
  const { result } = JSON.parse(await readFile(join(dir, 'work/check.json'), 'utf8'));
  assert.deepEqual([result.glyphs, result.warnings.length > 0], [12, true]);
  assert.deepEqual(Object.keys(result.warnings[0]).sort(), ['code', 'glyph', 'master', 'message']);
  assert.match(of('readFileSync("work/check.json"'), /^12 glyphs checked\nhandleTriangle \d+ in Black, BlackCondensed: 1 glyphs, O$/m, 'the count names each kind, how many, the masters and the glyphs');
  assert.match(of('man CODE'), /"definition"/);
  assert.match(of('man addExtremes'), /"masters": "all"/);
  assert.match(of('-e status'), /"id": "\$p1"/, 'the proposal is there in the next command');
  assert.match(of('render $p1'), /<svg/);
  assert.match(of('accept $p1'), /"saved"/, 'looked at, and still open to be accepted');
  assert.match(of('inspect --full'), /"address": "O\/BlackCondensed\/[^"]+",\s+"id": "[^"]+"/, 'the ids that an operation takes');
  const look = JSON.parse(of('triage FONT'));
  for (const key of ['stops', 'problems', 'unsaid', 'notes']) assert.ok(Array.isArray(look[key]), key);
  assert.deepEqual(await readdir(join(dir, 'work/out')), ['Exp-ufo.zip']);
  assert.deepEqual(await bytes(join(dir, 'given')), given, 'what the person gave');
  assert.deepEqual(await bytes(join(dir, 'work/source')), copy, 'the copy, which is the path every command is given');
  assert.deepEqual((await readdir(dir)).sort(), ['given', 'stemma', 'work'], 'a name with a command in it ran nothing');
});

test('what the skill says of exit codes, of a second --from and of a proposal that was not saved holds', async () => {
  const { dir, run } = await copied('export', 'Exp');
  await writeFile(join(dir, 'Font.ttf'), 'no font');
  const ttf = run('node stemma/bin/stemma.mjs triage Font.ttf');
  assert.equal(ttf.status, 2);
  assert.match(ttf.stderr, /give a UFO.*\.otf font/);
  const from = LINES.find((l) => l.includes('--from'));
  assert.ok(from);
  assert.equal(run(from).status, 0);
  assert.equal(run(from).status, 2);
  const propose = LINES.find((l) => l.includes('--propose'));
  assert.ok(propose?.endsWith(' -e save'));
  assert.equal(run(propose.slice(0, -' -e save'.length)).status, 0);
  assert.match(run('node stemma/bin/stemma.mjs work/font.stemma -e status').stdout, /"proposals": \[\]/);
  const list = join(dir, 'work/source/Exp-Regular.ufo/glyphs/contents.plist');
  await writeFile(list, '<<<<<<< HEAD');
  assert.equal(run('node stemma/bin/stemma.mjs triage FONT').status, 1);
});

test('the numbers of proposals are given anew in each run, as the skill warns, and the way it gives finds the right one', async () => {
  const { run } = await copied('export', 'Exp');
  const line = (/** @type {string[]} */ ...lines) => run(`node stemma/bin/stemma.mjs work/font.stemma --json ${lines.map((l) => `-e '${l}'`).join(' ')}`);
  /** @returns {{ id: string, why: string }[]} */
  const open = () => JSON.parse(line('status').stdout).result.proposals;
  assert.equal(run('node stemma/bin/stemma.mjs work/font.stemma --from FONT -e "check all"').status, 0);
  for (const g of ['O', 'H', 'q']) assert.equal(line(`edit setWidth width=640 --glyph ${g} --propose --why "Wider ${g}"`, 'save').status, 0);
  assert.deepEqual(open().map((p) => [p.id, p.why]), [['$p1', 'Wider O'], ['$p2', 'Wider H'], ['$p3', 'Wider q']]);
  assert.equal(line('accept $p1', 'save').status, 0);
  assert.deepEqual(open().map((p) => [p.id, p.why]), [['$p1', 'Wider H'], ['$p2', 'Wider q']], 'the old $p2 is $p1');
  assert.match(text, /These numbers are given anew in every run/);
  const accept = LINES.findIndex((l) => l.includes('accept $p1') && l.endsWith('-e save'));
  assert.ok(LINES[accept - 1].endsWith('-e status'), 'the skill looks again right before it accepts');
});

test('what a .glyphs file loses is said by triage in full and by the export in short, and an export can have the name of the font', async () => {
  const { dir, run } = await copied('glyphs/MontserratStrippedDown.glyphs', 'Montserrat.glyphs');
  const triage = JSON.parse(run('node stemma/bin/stemma.mjs triage work/source.glyphs --json').stdout);
  assert.match(triage.problems.map((/** @type {{ problem: string }} */ p) => p.problem).join(' '), /license.*alignmentZones.*layer guideLines/, 'the whole list, not cut short');
  const out = run('node stemma/bin/stemma.mjs work/font.stemma --from work/source.glyphs --out work/out --json -e "export glyphs"');
  assert.match(JSON.parse(out.stdout).result.notes.join(' '), /^Keep source\.glyphs: the import left out .* and [0-9]+ more\./);
  assert.deepEqual(await readdir(join(dir, 'work/out')), ['Montserrat.glyphs']);
  const theirs = await bytes(join(dir, 'given'));
  assert.match(run('node stemma/bin/stemma.mjs work/font.stemma --out given -e "export glyphs"').stderr, /it is the font this project was made from/);
  assert.deepEqual(await bytes(join(dir, 'given')), theirs);
});

test('a look at a proposal draws the glyph it changes and accepts nothing, and what an open leaves out unsaid is in the look at the file', async () => {
  const { dir, run } = await copied('export', 'Exp');
  assert.equal(run('node stemma/bin/stemma.mjs work/font.stemma --from FONT -e "edit addExtremes --glyph O --propose --why A" -e save').status, 0);
  const before = await bytes(join(dir, 'work/font.stemma'));
  const svg = (/** @type {string} */ lines) => JSON.parse(/** @type {string} */ (run(`node stemma/bin/stemma.mjs work/font.stemma --json ${lines}`).stdout.trim().split('\n').at(-1))).result.svg;
  const master = "-e 'master Black'";
  const now = svg(`${master} -e 'glyph O' -e render`), then = svg(`${master} -e 'render $p1'`);
  const whole = (/** @type {string} */ drawing) => drawing.replace(/\d+\.\d+/g, (n) => String(Math.round(Number(n)))); // an accept puts the nodes on whole units
  assert.equal(whole(then), whole(svg(`${master} -e 'accept $p1' -e 'glyph O' -e render`)), 'the O as it would be');
  assert.notEqual(then, now);
  assert.notEqual(now, svg(`${master} -e 'glyph H' -e render`));
  assert.deepEqual(await bytes(join(dir, 'work/font.stemma')), before);

  await writeFile(join(dir, 'work/elsewhere.fea'), 'feature liga {} liga;');
  await symlink('../../elsewhere.fea', join(dir, 'work/source/Exp-Regular.ufo/features.fea'));
  const { problems, unsaid } = JSON.parse(run('node stemma/bin/stemma.mjs triage FONT --json').stdout);
  assert.match(JSON.stringify(unsaid), /is a link/);
  assert.doesNotMatch(JSON.stringify(problems), /is a link/);
});

test('check all names the glyphs with quadratic curves, as the skill says, and an edit beside one goes through while one that changes it is refused', async () => {
  assert.match(text, /The code `curveNotChecked` is no fault in the font\. It names the quadratic curves of a glyph, whose handles and extremes Stemma does not judge\./);
  assert.match(text, /An edit that moves points, such as `moveHandle`, or replaces the curve, such as `curveToLine`, does what it says\. Any other edit that would change its shape is refused and says which curve it is\. The rest of the glyph is checked and can be edited/);
  const { dir, run } = await copied('external/Ext-Regular.ufo', 'Ext.ufo');
  // The q has a curve of two handles, a gets a contour of handles only, and the others have no such curve.
  await writeFile(join(dir, 'work/source.ufo/glyphs/a.glif'), '<?xml version="1.0" encoding="UTF-8"?>\n<glyph name="a" format="2"><advance width="300"/><outline><contour><point x="0" y="0"/><point x="100" y="0"/><point x="100" y="100"/><point x="0" y="100"/></contour></outline></glyph>');
  const stemma = (/** @type {string} */ rest) => run(`node stemma/bin/stemma.mjs work/font.stemma ${rest}`);
  const { result } = JSON.parse(stemma('--from work/source.ufo -e "check all" --json').stdout);
  const named = result.warnings.filter((/** @type {{ code: string }} */ w) => w.code === 'curveNotChecked');
  assert.deepEqual(named.map((/** @type {{ glyph: string }} */ w) => w.glyph).sort(), ['a', 'q']);
  // The acomb is built from the a.
  assert.match(text, /A fault in a glyph that others are built from is named in that glyph alone/);
  assert.match(await readFile(join(dir, 'work/source.ufo/glyphs/acomb.glif'), 'utf8'), /<component base="a"/);
  assert.deepEqual(result.warnings.filter((/** @type {{ glyph: string }} */ w) => w.glyph === 'acomb'), []);
  assert.match(stemma("-e 'man curveNotChecked'").stdout, /quadratic/);
  const [, segment] = /\b(s\d+)\b/.exec(named.find((/** @type {{ glyph: string }} */ w) => w.glyph === 'q').message) ?? [];
  assert.match(stemma(`-e "edit insertNode segment=${segment} at.t=0.5 --glyph q --propose"`).stderr, new RegExp(`${segment} is a quadratic curve`));
  assert.equal(stemma('-e "edit setWidth width=400 --glyph q --propose"').status, 0);
});

test('what the skill says that Stemma does not read, check or list is so', async () => {
  const curve = (/** @type {number} */ n) => /** @type {any} */ ({ id: 'p', closed: false, points: [{ id: 'a', kind: 'node', x: 0, y: 0 }, ...Array.from({ length: n }, (_, i) => ({ id: `h${i}`, kind: 'handle', x: 100 * (i + 1), y: 100 })), { id: 'b', kind: 'node', x: 500, y: 0, ufoType: 'qcurve' }] });
  assert.match(text, /It does not look at the outlines of in-between layers, of background layers or of the other variants of a smart part, except that a variant has to fit its part/);
  const bad = { width: 500, anchors: [], components: [], paths: [curve(2)] }, good = { ...bad, paths: [] };
  const warnings = (/** @type {any} */ glyph) => checkGlyph({ name: 'x', ...glyph }).length;
  assert.ok(warnings({ layers: { a: bad } }) > 0);
  assert.equal(warnings({ layers: { a: good }, intermediates: { i: bad }, smartLayers: { a: [bad] } }), 0);
  // The q of this font has a curve of three handles.
  assert.match(text, /and `handle` lists the handles:/);
  const { run } = await copied('export', 'Exp');
  const count = (/** @type {string} */ glyph) => JSON.parse(/** @type {string} */ (run(`node stemma/bin/stemma.mjs work/other.stemma --json --from work/source -e 'find "${glyph} / Black >> handle"'`.replace('other', glyph)).stdout.trim())).result.count;
  assert.deepEqual([count('q'), count('O') > 0], [3, true]);
  assert.match(run(`node stemma/bin/stemma.mjs work/O.stemma -e 'find "O / Black >> path" | inspect --full'`).stdout, /"id": "p\d+"/);
});

test('the copy takes one font under a plain name, keeps a designspace with its UFOs, and stops at what is not one font or at a folder that is there', async () => {
  const { dir, run } = await copied('export', 'Exp');
  const first = await bytes(join(dir, 'work'));
  const copy = (/** @type {string} */ from, /** @type {string} */ to) => run(LINES[1].replace(/DIR work$/, `${from} ${to}`));
  assert.match(copy('given', 'work').stderr, /work is there already/);
  assert.deepEqual(await bytes(join(dir, 'work')), first, 'a second run lays nothing over the first');
  assert.equal(copy('given/Exp', 'work2').stdout, 'work2/source\n');
  assert.ok((await readdir(join(dir, 'work2/source'))).includes('Exp.designspace'), 'the masters stay one font');
  await cp(join(dir, 'given/Exp/Exp-Black.ufo'), join(dir, 'two/A.ufo'), { recursive: true });
  assert.equal(copy('two', 'work3').stdout, 'work3/source.ufo\n');
  await symlink(join(dir, 'given/Exp/Exp-Regular.ufo'), join(dir, 'linked.ufo'));
  await symlink('../linked.ufo', join(dir, 'two/B.ufo'));
  assert.match(copy('two', 'work4').stderr, /not one font: \["A.ufo","B.ufo"\]/);
  await rm(join(dir, 'two/A.ufo'), { recursive: true });
  assert.match(copy('two', 'work4').stderr, /a link, not a font/);
  await symlink('../elsewhere.fea', join(dir, 'given/Exp/features.fea'));
  assert.equal(copy('given/Exp', 'work5').status, 0);
  assert.equal(await readlink(join(dir, 'work5/source/features.fea')), '../elsewhere.fea', 'a link inside a font is not followed');
});

test('an edit in one master, as the skill writes it, is in that master alone', async () => {
  const { run } = await copied('export', 'Exp');
  assert.equal(run('node stemma/bin/stemma.mjs work/font.stemma --from FONT -e "check O"').status, 0);
  const edit = /`(edit setWidth [^`]*)`/.exec(text)?.[1];
  assert.ok(edit);
  const { stdout } = run(`node stemma/bin/stemma.mjs work/font.stemma --json -e '${edit}' -e 'metrics O'`);
  const widths = Object.entries(JSON.parse(/** @type {string} */ (stdout.trim().split('\n').at(-1))).result.glyphs.O);
  assert.deepEqual(widths.filter(([, m]) => m.width === 640).map(([name]) => name), ['BlackCondensed']);
});
