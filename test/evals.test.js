import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCases, runCase } from '../evals/run.mjs';
import { loadAgentCases } from '../evals/agent-run.mjs';

// Every case is judged by `node evals/run.mjs`, and every reference by `node evals/agent-run.mjs --reference`: parts of
// `npm run check` and of CI beside these tests. So the tests hold that each fails when it should.
test('the two runners fail on a case that fails, and when there is none to run', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stemma-evals-')), cwd = fileURLToPath(new URL('..', import.meta.url));
  try {
    const run = (/** @type {string[]} */ ...args) => spawnSync(process.execPath, args, { cwd, encoding: 'utf8' });
    const file = (/** @type {string} */ name, /** @type {any[]} */ cases) => { writeFileSync(join(dir, name), JSON.stringify({ cases })); return join(dir, name); };
    const good = loadCases().find((/** @type {any} */ c) => c.id === 'masters-all'), wrong = { ...good, id: 'wrong', calls: ['edit nudge ids=n2 dx=10 dy=0'] };
    const agent = loadAgentCases().find((/** @type {any} */ c) => c.id === 'node-raise-inner-arch'), idle = { ...agent, id: 'idle', calls: [] };
    for (const [args, passes, fails] of /** @type {[string[], any, any][]} */ ([[['evals/run.mjs'], good, wrong], [['evals/agent-run.mjs', '--reference'], agent, idle]])) {
      const sound = run(...args, '--cases', file('sound.json', [passes]));
      assert.equal(sound.status, 0, sound.stdout + sound.stderr);
      assert.equal(run(...args, '--cases').status, 1, `${args[0]} with no file named`);
      const one = run(...args, '--cases', file('one.json', [passes, fails]));
      assert.equal(one.status, 1, args[0]);
      assert.match(one.stdout, new RegExp(`FAIL ${fails.id}[^]*: 1/2 `));
      assert.equal(run(...args, '--cases', file('none.json', [])).status, 1, `${args[0]} with no case`);
    }
    const empty = run('evals/agent-run.mjs', '--reference', '--cases', file('empty.json', [{ ...agent, id: 'empty', calls: ['status'], touches: [], expect: [{ point: 'n/Light/n7', x: 280, y: 465 }] }]));
    assert.equal(empty.status, 1);
    assert.match(empty.stdout, /FAIL empty\s+passes on the untouched font/);
  } finally { rmSync(dir, { recursive: true }); }
});

test('eval assertions fail when the calls do the wrong thing', async () => {
  // Negative controls: the right assertions with wrong calls must not pass.
  const byId = Object.fromEntries(loadCases().map((c) => [c.id, c]));
  const wrong = [
    { ...byId['masters-all'], calls: ['edit nudge ids=n2 dx=10 dy=0'] },
    { ...byId['vague-sharp'], calls: ['find all / all >> corner[turnAngle>=80]'] },
    { ...byId['autonomy-direct'], calls: ['propose nudge ids=n2 dx=0 dy=5 -- Nudge up'] },
    { ...byId['rounding-on'], settings: { font: { rounding: { enabled: false } } } },
    { ...byId['node-move-alone'], calls: ['edit moveNodes ids=n7 dx=0 dy=10'] },
    { ...byId['error-unknown-op'], calls: ['edit nudge ids=n2 dx=1 dy=0'] },
    { ...byId['model-edit-middle'], calls: [{ tool: 'edit', input: { steps: [{ op: 'insertNode', args: { segment: 's7', at: { t: 0.5 } } }], why: 'Add a point' } }] },
    { ...byId['glyph-create-letter'], calls: ['edit createGlyph char=k -- Create the letter K'] },
    { ...byId['glyph-rename-keeps-order'], calls: ['edit [{"op":"deleteGlyph","args":{"glyph":"o"}},{"op":"createGlyph","args":{"glyph":"o.alt","unicodes":[111]}}] -- Rename o'] },
    { ...byId['metrics-set-both-sidebearings'], calls: ['edit setSidebearings left=60 -- Space n'] },
    { ...byId['glyph-create-and-draw'], calls: [byId['glyph-create-and-draw'].calls[0].replace('"master":"Bold",', '"master":"Light",')] },
    { ...byId['stroke-diagonal-sits-on-baseline'], calls: [byId['stroke-diagonal-sits-on-baseline'].calls[0].replace('"cap":"horizontal"', '"cap":"butt"')] },
    { ...byId['shape-rectangle-per-master'], calls: [byId['shape-rectangle-per-master'].calls[0].replace('{"Light":40,"Bold":110}', '40')] },
    { ...byId['component-follows-base'], calls: [byId['component-follows-base'].calls[0], 'edit decomposeComponents --glyph o.copy -- Decompose', byId['component-follows-base'].calls[1]] },
    { ...byId['component-build-accented'], calls: [byId['component-build-accented'].calls[0], byId['component-build-accented'].calls[1].replace(',"useWidth":true', '')] },
    // Without the fixture the masters were never at one place, so nothing was moved apart (#931).
    ...['masters-apart-one', 'masters-apart-all'].map((id) => ({ ...byId[id], together: false })),
    ...['masters-apart-one', 'masters-apart-all'].map((id) => ({ ...byId[id], calls: ['edit setMaster master=Bold location.wght=600 -- Bold at 600'] })),
    { ...byId['draw-letter-K'], calls: ['draw H'] },
    { ...byId['draw-round-O'], calls: ['draw O --skeleton \'{"case":"upper","width":0.9,"sides":["round","round"],"strokes":[{"points":[["stem/2",0],["stem/2","H"]],"width":"stem","cap":"butt"}]}\''] },
    { ...byId['draw-H-crossbar'], calls: ['draw H --skeleton \'{"case":"upper","width":0.8,"sides":["straight","straight"],"strokes":[{"points":[["stem/2",0],["stem/2","H"]],"width":"stem","cap":"horizontal"},{"points":[["W-stem/2",0],["W-stem/2","H"]],"width":"stem","cap":"horizontal"}]}\''] },
    { ...byId['draw-existing-needs-replace'], calls: ['draw o --replace'] },
    { ...byId['draw-replace-existing'], calls: ['draw o'] },
    { ...byId['model-draw-letter'], calls: [{ tool: 'draw', input: { glyph: 'l', why: 'Create the letter k' } }] },
    { ...byId['model-bad-call-teaches'], calls: [{ tool: 'edit', input: { steps: [{ op: 'insertNode', args: { segment: 's7', at: { t: 0.9 } } }], why: 'Add a point' } }] },
    // Auto-tracing the sketch instead of rebuilding it: the trace overlaps the pencil lines but is not a drawing (#339).
    { ...byId['image-rebuild-sketch-n'], calls: [byId['image-rebuild-sketch-n'].calls[0], { tool: 'reference', input: { action: 'trace', glyph: 'n.sketch' } }] },
  ];
  for (const c of wrong) assert.equal((await runCase(c)).pass, false, `${c.id} should fail with the wrong calls`);
});

test('a spoil step changes the copy it names, or stops the case (#872)', async () => {
  const c = loadCases().find((/** @type {any} */ x) => x.id === 'autonomy-restore-the-rest'), at = c.calls.findIndex((/** @type {any} */ x) => x.spoil);
  const wrong = (/** @type {any} */ change) => runCase({ ...c, calls: c.calls.map((/** @type {any} */ x, /** @type {number} */ i) => (i === at ? { spoil: { ...x.spoil, ...change } } : x)) });
  await assert.rejects(wrong({ from: 'not there' }), /is in the copy of n 0 times, not once/);
  await assert.rejects(wrong({ checkpoint: 'Other' }), /Other has no copy of n in Light/);
  assert.equal((await runCase({ ...c, calls: c.calls.filter((/** @type {any} */ x) => !x.spoil) })).pass, false, 'with a sound copy n goes back too');
});

test('an auto-trace of a sketch fails the drawing checks a rebuild passes (#339)', async () => {
  const byId = Object.fromEntries(loadCases().map((c) => [c.id, c]));
  const c = byId['image-rebuild-sketch-n'];
  const traced = await runCase({ ...c, calls: [c.calls[0], { tool: 'reference', input: { action: 'trace', glyph: 'n.sketch' } }], expect: c.expect.filter((a) => 'checks' in a || 'nodeCount' in a) });
  assert.equal(traced.pass, false);
  assert.match(traced.failures.join(' '), /missingExtremum/);
  assert.match(traced.failures.join(' '), /nodes, expected at most 14/);
});

test('nodeCount checks both bounds, and a checks assertion with no codes fails instead of throwing', async () => {
  const byId = Object.fromEntries(loadCases().map((c) => [c.id, c]));
  const c = byId['image-rebuild-sketch-n'];
  const traced = { ...c, calls: [c.calls[0], { tool: 'reference', input: { action: 'trace', glyph: 'n.sketch' } }] };
  const both = await runCase({ ...traced, expect: [{ nodeCount: 'n.sketch/Light', atLeast: 8, atMost: 14 }] });
  assert.equal(both.pass, false);
  assert.match(both.failures.join(' '), /expected at most 14/);
  const bare = await runCase({ ...c, expect: [{ checks: 'n.sketch' }] });
  assert.equal(bare.pass, false);
  assert.match(bare.failures.join(' '), /needs none/);
});
