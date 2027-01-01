// Run from the repo root. Only the committed tree is input to the preview builder.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPreview } from '../scripts/build-preview.mjs';
import { pinSources, runtime } from './published.mjs';
import { snapshot } from './serve.mjs';

const git = (...args) => execFileSync('git', args, { maxBuffer: 64 * 1024 * 1024 });

export async function build() {
  const sha = git('rev-parse', 'HEAD').toString().trim();
  const dir = mkdtempSync(join(tmpdir(), 'stemma-review-'));
  const tree = join(dir, 'archive');
  const out = join(dir, 'site');
  const paths = ['design-system', 'docs/design', 'src', 'index.html', 'gateway/replay', 'gateway/config.json'];
  mkdirSync(tree);
  try {
    const entries = git('ls-tree', '-r', '-z', sha, '--', ...paths).toString().split('\0');
    if (entries.some(entry => entry && !entry.startsWith('100'))) throw new Error('Expected regular files in the review tree');
    execFileSync('tar', ['-xf', '-', '-C', tree], { input: git('archive', sha, ...paths) });
    const { manifest } = await buildPreview({ src: tree, out, scope: 'review-' + sha, sha, label: 'Review ' + sha.slice(0, 7) });
    // Leave authoring notes and types in the repository. Preserve runtime modules and licences.
    for (const path of readdirSync(join(out, 'src'), { recursive: true })) {
      if (/\.md$|\.d\.m?ts$|\bmodule\.json$|\bcolors\.request\.json$/.test(path)) rmSync(join(out, 'src', path));
    }
    mkdirSync(join(out, 'design-system'));
    for (const name of runtime) {
      let text = readFileSync(join(tree, 'design-system', name), 'utf8');
      text = pinSources(text, tree, sha);
      if (name === 'index.html') {
        text = text.replace('<head>', '<head>\n  <meta name="stemma-review" content="' + sha + '">');
      }
      writeFileSync(join(out, 'design-system', name), text);
    }
    const { hashes } = snapshot(out);
    return { dir, sha, builtAt: manifest.builtAt, hashes };
  } finally {
    rmSync(tree, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log((await build()).dir);
