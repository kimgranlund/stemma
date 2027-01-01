// The product's own texts (src/ui/product.json): the head of the main page, the picture a shared link shows, the sentences in
// the other pages, the README, the intent and the package, the copies of the logo, and the check that none is changed alone (scripts/build-texts.mjs, scripts/share-card.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { MADE, PLACES, pageTexts, textProblems, withMark, withTexts } from '../scripts/build-texts.mjs';
import { CARD, SIZE, cardProblem, signed } from '../scripts/share-card.mjs';
import { buildPreview } from '../scripts/build-preview.mjs';
import { CHECKS } from '../scripts/lint/checks.mjs';
import { tempDir } from './support/tempDirs.js';

const REPO = new URL('..', import.meta.url).pathname, read = (/** @type {string} */ p) => readFileSync(join(REPO, p));
const product = JSON.parse(String(read('src/ui/product.json'))), html = String(read('index.html')), png = read(CARD);

test('the main page has the texts of src/ui/product.json, and a change in either shows', () => {
  assert.equal(withTexts(html, product), html);
  assert.notEqual(withTexts(html, { ...product, page: { ...product.page, title: 'Another title' } }), html);
  const byHand = html.replace(product.page.description, 'You draw.');
  assert.notEqual(byHand, html);
  assert.equal(withTexts(byHand, product), html, 'writing them again mends it');
  assert.throws(() => withTexts('<title>Stemma</title>', product), /no place for the texts/);
  // Beside them the page has no second one, which a search engine could take instead.
  const own = pageTexts(product);
  assert.doesNotMatch(html.slice(0, html.indexOf('<body')).replace(own, ''), /<title|name="description"|rel="canonical"|property="og:|name="twitter:/);
});

test('the promise is the same line in the title, in the picture and in its description, and the link leads to the picture', () => {
  const line = product.card.line, said = line[0].toLowerCase() + line.slice(1);
  assert.equal(product.page.title, `Stemma: ${said}`);
  assert.ok(product.card.alt.endsWith(`the words Stemma, ${said}`));
  const image = pageTexts(product).match(/og:image" content="([^"]+)"/)?.[1] ?? '';
  assert.ok(image.startsWith(product.site) && read(image.slice(product.site.length)).equals(png), image);
});

test('the address has the form the page and the previews workflow join paths to, and the README and the reference name it', () => {
  assert.match(product.site, /^https:\/\/[a-z0-9.-]+\/$/);
  assert.match(String(read('.github/workflows/previews.yml')), /^ +site_url=\$\(jq -er \.site src\/ui\/product\.json\)$/m);
  for (const p of ['README.md', 'docs/reference/code.md']) assert.ok(String(read(p)).includes(product.site), p);
});

test('the title, the description and the shared link say the same, and the marks in a text are escaped', () => {
  const page = pageTexts({ ...product, page: { ...product.page, title: 'A & "B" <c>' } });
  assert.match(page, /<title>A &amp; &quot;B&quot; &lt;c&gt;<\/title>/);
  assert.match(page, /og:title" content="A &amp; &quot;B&quot; &lt;c&gt;"/);
  const said = [...pageTexts(product).matchAll(/(?:name="description"|property="og:description") content="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(said, Array(2).fill(`${product.page.description} ${product.page.chatRecorded}`));
});

test('main\'s page names its own address and is for search engines; a preview has no canonical link and asks to be left out', async () => {
  const head = async (/** @type {string} */ scope, /** @type {string} */ src = REPO) => { const out = await tempDir('stemma-texts-'); await buildPreview({ src, out, scope }); const page = readFileSync(join(out, 'index.html'), 'utf8'); return page.slice(0, page.indexOf('</head>')); };
  const canonical = (/** @type {string} */ page) => [...page.matchAll(/<link[^>]*canonical[^>]*>/g)].map((m) => m[0]), hidden = '<meta name="robots" content="noindex">';
  const [main, preview] = [await head('main'), await head('pr-7')];
  assert.deepEqual(canonical(main), [`<link rel="canonical" href="${product.site}">`]);
  assert.ok(!main.includes('noindex'));
  assert.deepEqual(canonical(preview), []);
  assert.equal(preview.split(hidden).length, 2);
  // A branch from before this change has no address to take out, and is left out all the same.
  const old = await tempDir('stemma-texts-');
  cpSync(join(REPO, 'src'), join(old, 'src'), { recursive: true });
  writeFileSync(join(old, 'index.html'), html.replace(/<link rel="canonical"[^>]*>\n/, ''));
  assert.ok((await head('pr-8', old)).includes(hidden));
});

test('the published page says the chat plays a recording until it has a chat address', async () => {
  const page = async (/** @type {string} */ chat) => { const out = await tempDir('stemma-texts-'); await buildPreview({ src: REPO, out, scope: 'main', chat }); return readFileSync(join(out, 'index.html'), 'utf8'); };
  const [recorded, live] = [await page(''), await page('https://chat.example/v1/messages')];
  assert.ok(recorded.includes(product.page.chatRecorded) && !recorded.includes(product.page.chatLive));
  assert.ok([recorded, live].every((page) => page.includes(`<link rel="canonical" href="${product.site}">`)));
  assert.ok(live.includes(product.page.chatLive) && !live.includes(product.page.chatRecorded));
});

test('the share card is the one of this line, this logo and this font, unchanged since it was drawn', () => {
  assert.equal(cardProblem(png, product), null);
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [SIZE.width, SIZE.height]);
  assert.match(String(cardProblem(png, { ...product, card: { ...product.card, line: 'Another line' } })), /stale/);
  // One byte anywhere: the signature, the size, the pixels, a checksum, the note's own, the end; and a file cut short, or longer.
  const note = png.indexOf('tEXt'), flip = (/** @type {number} */ i) => { const b = Buffer.from(png); b[i] ^= 1; return b; };
  const gamma = Buffer.concat([png.subarray(0, 33), Buffer.from('0000000467414d410000b18f0bfc6105', 'hex'), png.subarray(33)]);
  for (const b of [flip(0), flip(17), flip(30), flip(2000), flip(note - 5), flip(png.length - 13), flip(png.length - 1), png.subarray(0, -12), Buffer.concat([png, Buffer.alloc(5000)]), gamma]) assert.match(String(cardProblem(b, product)), /changed by hand/);
  assert.match(String(cardProblem(null, product)), /missing/);
  // As another tool saves it: without the note.
  const at = png.indexOf('tEXt') - 4, bare = Buffer.concat([png.subarray(0, at), png.subarray(at + 12 + png.readUInt32BE(at))]);
  assert.match(String(cardProblem(bare, product)), /stale/);
  assert.deepEqual(signed(bare, product), png);
});

test('each other place has its text once, and one that differs, is gone or is there twice is named', () => {
  const file = (/** @type {string} */ f) => String(read(f));
  assert.deepEqual(textProblems(file, product), []);
  const p = product, tags = (/** @type {any} */ t) => [`<title>${t.title}</title>`, `<meta name="description" content="${t.description}">`];
  assert.deepEqual(Object.fromEntries(Object.entries(PLACES).map(([name, texts]) => [name, texts(p)])), {
    'about.html': tags(p.about), 'design-system/index.html': tags(p.guide), 'docs/INTENT.md': [p.intent, `**P-007. ${p.storage}**`], 'AGENTS.md': [p.intent],
    'README.md': [`${p.card.line}. ${p.page.description}`, p.license, ...Object.entries(p.pictures).map(([file, alt]) => `![${alt}](${file})`)], 'package.json': [`"description": "${p.package}"`],
  });
  for (const [name, texts] of Object.entries(PLACES)) for (const text of texts(product)) {
    for (const change of ['', `${text} ${text}`, text.toUpperCase()]) {
      const [said, ...more] = textProblems((f) => (f === name ? file(f).replace(text, () => change) : file(f)), product);
      assert.deepEqual([said, more], [`${name} must have this text of src/ui/product.json once: ${text}`, []]);
    }
  }
});

test('each copy of the logo is the one design-system/identity.js draws, in the colors Kim approved', () => {
  const own = (/** @type {string} */ f) => String(read(f));
  for (const [file, { make }] of Object.entries(MADE)) assert.equal(make(own(file), product), own(file), file);
  for (const [file, px] of [['src/ui/favicon.svg', 16], ['src/ui/stemma.svg', 24]]) {
    assert.match(own(String(file)), new RegExp(`^<svg [^>]*width="${px}" height="${px}"`));
    assert.deepEqual([...new Set(own(String(file)).match(/#[0-9a-f]{6}/g))].sort(), ['#161815', '#eb4719', '#f8f2e4']);
  }
  // On the page the mark follows the theme: the spine alone has a color of its own.
  const page = own('about.html'), art = page.slice(page.indexOf('<!-- mark -->'), page.indexOf('<!-- /mark -->'));
  assert.deepEqual([...new Set(art.match(/#[0-9a-f]{6}|var\(--\w+\)/g))].sort(), ['#eb4719', 'var(--ink)', 'var(--panel)']);
  assert.match(art, /<svg [^>]*width="32" height="32"[^>]*aria-hidden="true"/);
  assert.match(page, /header svg \{ width: 32px; height: 32px;/, 'shown at the size it is drawn for');
  assert.ok(art.includes('stroke-width="2.45"') && art.includes('stroke-width="0.78"') && !art.includes('M31,16'), 'the 32 px mark, without the icon\'s frame');
  assert.throws(() => withMark('<header></header>'), /no place for the mark/);
});

test('the main page, the about page and the comparison of editors have the tab icon', () => {
  for (const [page, href] of [['index.html', 'src/ui/favicon.svg'], ['about.html', 'src/ui/favicon.svg'], ['design-system/editors.html', '../src/ui/favicon.svg']]) {
    assert.ok(String(read(page)).includes(`<link rel="icon" type="image/svg+xml" href="${href}">`), page);
  }
  // The guide draws its own from the same source as it opens, which design-system/identity-check.mjs holds.
});

test('validate runs the check, which fails for a page or a picture changed alone, and writes the page again', async () => {
  assert.match(JSON.parse(String(read('package.json'))).scripts.validate, /build-texts\.mjs --check/);
  // Its real path: a script asks whether it is the one run by comparing paths, and a Mac's temporary folder is a link.
  const dir = realpathSync(await tempDir('stemma-texts-')), at = (/** @type {string} */ p) => join(dir, p);
  for (const p of ['scripts/build-texts.mjs', 'scripts/page-policy.mjs', 'scripts/share-card.mjs', 'design-system/identity.js', 'src/ui/product.json', CARD, ...Object.keys(PLACES), ...Object.keys(MADE)]) cpSync(join(REPO, p), at(p), { recursive: true });
  for (const p of ['src/vendor', 'src/store', 'src/core']) symlinkSync(join(REPO, p), at(p));
  const run = (/** @type {string[]} */ ...a) => { const r = spawnSync(process.execPath, [at('scripts/build-texts.mjs'), ...a], { encoding: 'utf8' }); return [r.status, r.stdout + r.stderr]; };
  const says = (/** @type {any[]} */ [status, text], /** @type {number} */ want, /** @type {RegExp} */ words) => { assert.equal(status, want, text); assert.match(text, words); };
  says(run('--check'), 0, /say what src\/ui\/product\.json says/);
  writeFileSync(at('index.html'), html.replace(product.page.title, 'Another title'));
  says(run('--check'), 1, /index\.html differs from/);
  says(run(), 0, /say what src\/ui\/product\.json says/);
  assert.equal(readFileSync(at('index.html'), 'utf8'), html);
  for (const file of Object.keys(MADE)) {
    const own = String(read(file)), [was, now] = file === 'index.html' ? [product.page.title, 'Another title'] : file.startsWith('design-system/') ? ["object-src 'none'", 'object-src *'] : ['stroke-width="', 'stroke-width="9'], other = own.replace(was, now);
    assert.notEqual(other, own);
    writeFileSync(at(file), other);
    says(run('--check'), 1, new RegExp(`^${file.replaceAll('.', '\\.')} differs from [^\\n]+\\n$`));
    assert.equal(readFileSync(at(file), 'utf8'), other, 'a check writes nothing');
    says(run(), 0, /each copy of the logo/);
    assert.equal(readFileSync(at(file), 'utf8'), own);
  }
  writeFileSync(at(CARD), png.subarray(0, -12));
  says(run('--check'), 1, /changed by hand/);
  writeFileSync(at(CARD), png);
  writeFileSync(at('README.md'), String(read('README.md')).replace(product.license, ''));
  says(run('--check'), 1, /README\.md must have this text/);
});

test('the supplied Paper Mono is the file its README names, with its license beside it', () => {
  const dir = 'src/vendor/paper-mono/', sum = createHash('sha256').update(read(`${dir}PaperMono-wght.woff2`)).digest('hex');
  assert.ok(String(read(`${dir}README.md`)).includes(sum));
  for (const f of ['OFL.txt', 'LICENSE.txt']) assert.match(String(read(dir + f)), /SIL OPEN FONT LICENSE Version 1\.1/);
});

test('the editor and the guide set their monospace in the supplied Paper Mono, and name another only where it is missing', () => {
  const file = 'vendor/paper-mono/PaperMono-wght.woff2', css = String(read('src/app.css'));
  assert.match(css, new RegExp(`@font-face \\{ font-family: "Paper Mono"; src: url\\(${file.replaceAll('.', '\\.')}\\) format\\("woff2"\\); font-weight: 100 800;`));
  assert.match(css, /--ui-mono: "Paper Mono", /);
  assert.ok(String(read('index.html')).includes(`<link rel="preload" href="src/${file}" as="font" type="font/woff2" crossorigin>`));
  // design-system/editors.css draws three studies, one of which names its fonts itself.
  const sheets = ['src/app.css', ...readdirSync(join(REPO, 'design-system')).filter((f) => f.endsWith('.css') && f !== 'editors.css').map((f) => `design-system/${f}`)];
  assert.deepEqual(sheets.flatMap((f) => String(read(f)).split('\n').filter((l) => /(?:ui-)?monospace[;,}]/.test(l) && !l.includes('--ui-mono:')).map((l) => `${f}: ${l.trim()}`)), []);
});

test('every link in the README and the reference leads to a file, and to a heading where it names one, and each page of the reference is in the README', () => {
  const pages = readdirSync(join(REPO, 'docs/reference')).map((f) => `docs/reference/${f}`);
  /** The headings of a page as GitHub names them; a line in a code block is none. @param {string} text */
  const headings = (text) => [...text.replace(/^```[\s\S]*?^```/gm, '').matchAll(/^#+ (.+)$/gm)].map((m) => m[1].toLowerCase().replace(/[^\p{L}\p{N}\- ]/gu, '').replaceAll(' ', '-'));
  /** @param {string} page @param {string} text @returns {string[]} */
  const dead = (page, text) => [...text.matchAll(/\]\((?!https?:)([^)\s]*)\)/g)].map((m) => m[1]).filter((link) => {
    const [path, heading] = link.split('#'), file = path ? join(dirname(page), path) : page;
    return !existsSync(join(REPO, file)) || (heading !== undefined && !headings(file === page ? text : String(read(file))).includes(heading));
  });
  for (const page of ['README.md', ...pages]) assert.deepEqual(dead(page, String(read(page))), [], page);
  assert.deepEqual(dead('README.md', '# Run it\n[a](#run-it) [b](#gone) [c](docs/gone.md) [d](docs/voice.md#gone) [e](https://x.y)'), ['#gone', 'docs/gone.md', 'docs/voice.md#gone']);
  for (const page of pages) assert.ok(String(read('README.md')).includes(`](${page})`), page);
});

test('the checks of what people see read each page of the reference as they read the README, and what the agent is given to read', async () => {
  for (const name of ['other-apps', 'voice']) {
    const input = /** @type {any} */ (CHECKS).find((/** @type {any} */ c) => c.name === name).input, seen = new Set((await input(REPO)).pages.map((/** @type {any} */ x) => x.key));
    for (const page of ['README.md', ...readdirSync(join(REPO, 'docs/reference')).map((f) => `docs/reference/${f}`), 'gateway/system.md', 'src/skills/builtin/figure-sets.md']) assert.ok(seen.has(`text ${page}`), `${name}: ${page}`);
  }
});
