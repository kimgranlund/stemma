// The page for agents, llms.txt: its commands run as written, its links lead to files of the repository, and main's page alone has it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPreview } from '../scripts/build-preview.mjs';
import { tempDir } from './support/tempDirs.js';

const REPO = fileURLToPath(new URL('..', import.meta.url)), text = readFileSync(join(REPO, 'llms.txt'), 'utf8');
const RAW = 'https://raw.githubusercontent.com/kimgranlund/stemma/main/', REPOSITORY = 'https://github.com/kimgranlund/stemma';
const { site } = JSON.parse(readFileSync(join(REPO, 'src/ui/product.json'), 'utf8'));

test('every link of llms.txt leads to a file of the repository, the repository or the public page', () => {
  const links = text.match(/https?:\/\/[^\s)]+/g) ?? [], files = links.filter((l) => l.startsWith(RAW)).map((l) => l.slice(RAW.length));
  assert.deepEqual(files, ['docs/check-font/SKILL.md', 'docs/reference/outside.md', 'docs/reference/files.md', 'AGENTS.md']);
  for (const f of files) assert.ok(existsSync(join(REPO, f)), f);
  assert.deepEqual(links.filter((l) => !l.startsWith(RAW)), [site, REPOSITORY, site]);
  // The form of llms.txt (https://llmstxt.org/, read on 31 December 2026): a title, a summary, text with no H2, then H2 lists of links only.
  assert.match(text, /^# Stemma\n\n> /);
  assert.match(text.slice(text.indexOf('\n## ')), /^\n## More\n\n(?:- \[[^\]]+\]\([^)]+\): .+\n)+$/);
});

test('every command of llms.txt runs as it is written', async () => {
  const commands = [...text.matchAll(/`([^`]*stemma\.mjs[^`]*)`/g)].map((m) => m[1]);
  assert.equal(commands.length, 5);
  const project = join(await tempDir('stemma-llms-'), 'my.stemma');
  const run = (/** @type {string} */ part, input = '') => {
    const line = commands.find((c) => c.includes(part));
    assert.ok(line, part);
    const r = spawnSync('/bin/sh', ['-c', line.replace('FOLDER.stemma', project).replace('FONT', 'test/fixtures/external/Ext-Regular.ufo').replace('NAME', 'missingExtremum')], { cwd: REPO, input, encoding: 'utf8' });
    assert.equal(r.status, 0, `${line}\n${r.stderr}`);
    return r.stdout;
  };
  run('--from FONT');
  assert.ok(existsSync(join(project, 'stemma.json')));
  assert.throws(() => run('--from FONT'), /already/, 'once');
  assert.match(run('--help'), /--from/);
  const help = JSON.stringify(run('-e help --json').trim().split('\n').map((l) => JSON.parse(l)));
  for (const name of ['setWidth', 'addExtremes']) assert.ok(help.includes(name), name);
  assert.match(run('man NAME'), /extrem/i);
  // An edit is held only with --propose, as the page says.
  const edit = (/** @type {string[]} */ ...more) => spawnSync(process.execPath, ['bin/stemma.mjs', project, '-e', ['edit setWidth width=640 --glyph a', ...more].join(' ')], { cwd: REPO, input: '', encoding: 'utf8' }).stdout;
  assert.match(text, /that takes `--propose`: without it, an edit applies at once/);
  assert.match(edit('--propose'), /"proposal"/);
  assert.match(edit(), /"applied": ?true/);
  const ask = (/** @type {number} */ id, /** @type {string} */ method, params = {}) => `${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`;
  assert.match(run('mcp FOLDER.stemma', ask(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } }) + ask(2, 'tools/list')), /"edit"/);
});

test('main\'s page has llms.txt as it is, and a preview does not', async () => {
  const built = async (/** @type {string} */ scope) => { const out = await tempDir('stemma-llms-'); await buildPreview({ src: REPO, out, scope }); return join(out, 'llms.txt'); };
  assert.equal(readFileSync(await built('main'), 'utf8'), text);
  assert.equal(existsSync(await built('pr-7')), false);
});
