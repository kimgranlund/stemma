#!/usr/bin/env node
// Pictures of the app's sections (issue #1091): `export image chat` hands over a PNG that looks like the section, the whole
// of it where it scrolls, and `export image canvas --format svg` its shapes. Needs a server in replay mode: npm start -- --replay gateway/replay
//   node scripts/section-image-smoke.cjs [url] [--webkit]
// Every section of the list exports or says what to open, and each picture is held against the section on screen; the chat's is as
// high as the whole feed; a scrolled list keeps its heading; a font built here, an image sent and one traced over are in it; the page is as it
// was afterwards, and nothing is asked from another address. The page is set in Menlo, so that all but the last part compares one font with itself.

const { statSync, readFileSync, readdirSync } = require('node:fs');
const { join, relative } = require('node:path');
const { pathToFileURL } = require('node:url');
const playwright = require('playwright');

const args = process.argv.slice(2);
const url = args.find((a) => /^https?:/.test(a)) ?? 'http://localhost:5173/';

/** A font of the test fixtures, built as an export builds it, in base64. */
async function built() {
  const root = join(__dirname, '..'), dir = join(root, 'test/fixtures/export');
  const load = (/** @type {string} */ path) => import(pathToFileURL(join(root, path)).href);
  const [{ readSources }, { exportTargets }, { compileTarget }] = await Promise.all(['src/store/ufo.js', 'src/export/sources.js', 'src/export/compile.js'].map(load));
  const tree = new Map(readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).map((p) => [`src/${relative(dir, p)}`, new Uint8Array(readFileSync(p))]));
  const { font } = readSources(tree, 'src/Exp.designspace');
  const { bytes } = await compileTarget(font, exportTargets(font).targets[0], { format: 'otf', tree, srcDir: 'src' });
  return Buffer.from(bytes).toString('base64');
}

(async () => {
  const browser = await playwright[args.includes('--webkit') ? 'webkit' : 'chromium'].launch();
  let failed = false;
  const check = (ok, msg) => { console.log(ok ? 'ok' : 'FAIL', msg); if (!ok) failed = true; };
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 800 }, deviceScaleFactor: 2, colorScheme: args.includes('--dark') ? 'dark' : 'light' });
    page.on('pageerror', (e) => check(false, e.message));
    const elsewhere = [];
    page.on('request', (r) => { if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== new URL(url).origin) elsewhere.push(r.url()); });
    await page.goto(url);
    await page.waitForFunction(() => window.stemma?.session);
    // The editor's monospace is the file supplied with it: on a Mac with Paper Mono installed, document.fonts holds none without the page's rule (measured 30 December 2026, Chromium and WebKit).
    const mono = await page.evaluate(async () => {
      await document.fonts.ready;
      const faces = [...document.fonts].filter((f) => f.family.replaceAll('"', '') === 'Paper Mono');
      return { faces: faces.map((f) => f.status), tab: getComputedStyle(document.querySelector('#tab-chat')).fontFamily, code: getComputedStyle(document.querySelector('.chat-start code')).fontFamily };
    });
    check(mono.faces.join() === 'loaded' && [mono.tab, mono.code].every((f) => /^"?Paper Mono"?,/.test(f)), `the editor's monospace is the supplied Paper Mono (${JSON.stringify(mono)})`);
    // Without it Chromium on Linux gives the supplied face whole pixels per letter, and narrow labels are cut (src/app.css). The style is the same on every system, the cut is not.
    const loose = await page.evaluate(() => ['button', 'input', 'select', 'textarea', 'summary', 'dialog', 'code'].filter((tag) => {
      const el = document.body.appendChild(document.createElement(tag)), rendering = getComputedStyle(el).textRendering;
      el.remove();
      return rendering.toLowerCase() !== 'geometricprecision';
    }));
    check(!loose.length, `text keeps its exact widths in every control (${loose.join(', ') || 'all'})`);
    // A font of the system: WebKit draws none the person installed in an SVG image, so there the letters would differ (sectionImage.js, closer).
    await page.addStyleTag({ content: '*:not([style*="stemma-build"], [style*="Kim"], [style*="Paper Mono"]), *::before, *::after { font-family: Menlo, monospace !important; }' });
    for (const text of ['/check', '/metrics', '/status', '/check', '/metrics']) {
      await page.getByLabel('Message the agent').fill(text);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(400);
    }
    /** Run a line as the person types it: what it answers, and the file it hands over. */
    const run = async (line, open = null) => {
      const [file, said] = await Promise.all([
        page.waitForEvent('download', { timeout: 15000 }).catch(() => null),
        page.evaluate(([l, o]) => import('/src/agent/cli.js').then((m) => { if (o) document.querySelector(o).click(); return m.runCommand(window.stemma.session, l); }).then((r) => ({ r }), (e) => ({ error: e.message })), [line, open]),
      ].map((p, i, all) => (i ? p : Promise.race([p, all[1].then((x) => (x.error || !line.startsWith('export ') ? null : p))]))));
      return { ...said, name: file?.suggestedFilename(), bytes: file && readFileSync(await file.path()) };
    };
    /**
     * How much of what is drawn on screen the picture has wrong: of the pixels that stand out from the ground in either, the
     * share that differ clearly, both halved so the edge of a letter counts for little. A blank picture scores 1.
     * WebKit sets text a pixel or two elsewhere in an SVG image, so there a pixel is right when one that near is its match.
     */
    const wrong = (picture, shot, from = 0, near = args.includes('--webkit') ? 2 : 0) => page.evaluate(async ([a, b, top, near]) => {
      const [x, y] = await Promise.all([a, b].map(async (s) => { const i = new Image(); i.src = `data:image/png;base64,${s}`; await i.decode(); return i; }));
      const w = y.width >> 1, h = y.height >> 1;
      const px = (i, up) => { const c = new OffscreenCanvas(w, h).getContext('2d'); c.drawImage(i, 0, up, y.width, y.height, 0, 0, w, h); return c.getImageData(0, 0, w, h).data; };
      const p = px(x, top < 0 ? x.height - y.height : top), q = px(y, 0), far = (m, i, n, k) => Math.abs(m[i] - n[k]) + Math.abs(m[i + 1] - n[k + 1]) + Math.abs(m[i + 2] - n[k + 2]);
      const count = new Map();
      for (let i = 0; i < q.length; i += 4) { const k = (q[i] << 16) | (q[i + 1] << 8) | q[i + 2]; count.set(k, (count.get(k) ?? 0) + 1); }
      const g = [...count].sort((m, n) => n[1] - m[1])[0][0], ground = [g >> 16, (g >> 8) & 255, g & 255];
      const lost = (m, n, i) => { // whether the pixel of m has no match in n
        // near: a line half a pixel over is two paler ones, so a share of the darker of the two is allowed.
        const enough = (k) => (near ? Math.max(90, 0.6 * Math.max(far(m, i, ground, 0), far(n, k, ground, 0))) : 90);
        const cx = (i >> 2) % w, cy = Math.floor((i >> 2) / w);
        for (let r = Math.max(0, cy - near); r <= Math.min(h - 1, cy + near); r++) for (let c = Math.max(0, cx - near); c <= Math.min(w - 1, cx + near); c++) { const k = 4 * (r * w + c); if (far(m, i, n, k) <= enough(k)) return false; }
        return true;
      };
      let ink = 0, off = 0;
      for (let i = 0; i < q.length; i += 4) { const d = far(p, i, q, i) > 90; if (d || far(q, i, ground, 0) > 90) ink++; if (d && (lost(q, p, i) || lost(p, q, i))) off++; }
      return ink ? off / ink : 1;
    }, [picture.toString('base64'), shot.toString('base64'), from, near]);
    /** The picture of a section against the section on screen. */
    const LIMIT = 0.1;
    const like = async (id, find, picture, from) => {
      const share = picture ? await wrong(picture, await page.locator(find).screenshot(), from) : 1;
      check(share < LIMIT, `${id} looks as on screen (${(share * 100).toFixed(1)}% of what is drawn differs)`);
    };

    /** A heading that stays in place, by itself: it is too small a part of the section to count there. */
    const headed = async (what, find, head, picture) => {
      const [box, part] = [await page.locator(find).boundingBox(), await page.locator(head).first().boundingBox()];
      const cut = await page.evaluate(async ([s, x, y, w, h]) => { const i = new Image(); i.src = `data:image/png;base64,${s}`; await i.decode(); const c = Object.assign(document.createElement('canvas'), { width: w, height: h }); c.getContext('2d').drawImage(i, -x, -y); return c.toDataURL().split(',')[1]; }, [picture.toString('base64'), ...[part.x - box.x, part.y - box.y, part.width, part.height].map((v) => Math.round(v * 2))]);
      const share = await wrong(Buffer.from(cut, 'base64'), await page.screenshot({ clip: part }), 0, 2);
      check(share < 0.2, `${what}: its heading is where it is on screen (${(share * 100).toFixed(1)}% differs)`);
    };

    const sections = await page.evaluate(() => import('/src/ui/imageSections.js').then((m) => m.IMAGE_SECTIONS));
    for (const s of sections) check(await page.locator(s.find).count() === (s.id === 'find' ? 0 : 1), `${s.id}: its element is on the page ${s.id === 'find' ? 'only while its pane is open' : 'once'}`);
    const before = await page.evaluate(() => [document.body.innerHTML, document.querySelector('#chat [data-chat-log]').scrollTop, document.querySelectorAll('iframe').length]);

    const feed = page.locator('#chat [data-chat-log]');
    const [whole, seen] = await feed.evaluate((e) => [e.scrollHeight, e.clientHeight]);
    check(whole > seen * 1.2, `the feed is longer than the window (${whole} over ${seen})`);
    const chat = await run('export image chat');
    check(chat.name === 'stemma-chat.png' && chat.r?.height === whole * 2, `the chat: ${chat.name}, ${chat.r?.width} by ${chat.r?.height} (${chat.error ?? 'no error'})`);
    const after = await page.evaluate(() => [document.body.innerHTML, document.querySelector('#chat [data-chat-log]').scrollTop, document.querySelectorAll('iframe').length]);
    check(JSON.stringify(after) === JSON.stringify(before), 'the page is as it was');
    // The end of the picture against the end of the feed on screen.
    await feed.evaluate((e) => { e.scrollTop = e.scrollHeight; });
    await like('the end of the chat', '#chat [data-chat-log]', chat.bytes, -1);
    check(await wrong(chat.bytes, await page.locator('#canvas-wrap').screenshot()) > 0.5, 'that comparison tells another picture apart');

    for (const s of sections.filter((x) => x.id !== 'chat')) {
      const shown = await page.locator(s.find).isVisible();
      const r = await run(`export image ${s.id}`);
      if (!shown) { check(!r.name && r.error?.includes(s.open), `${s.id}, not on screen: ${r.error}`); continue; }
      check(r.name === `stemma-${s.id}.png`, `${s.id}: ${r.name ?? r.error}`);
      await like(s.id, s.find, r.bytes);
    }
    for (const tab of ['decisions', 'changes', 'problems']) {
      await page.locator(`#tab-${tab}`).click();
      const r = await run(`export image ${tab}`);
      check(r.name === `stemma-${tab}.png`, `${tab}, opened: ${r.name ?? r.error}`);
      await like(tab, `#panel-${tab}`, r.bytes);
    }
    await page.evaluate(() => { const s = window.stemma.session; s.canvas.setSelection(s.font.glyphs.n.layers[s.state.master].paths[0].points.slice(0, 3).map((p) => p.id)); });
    await page.locator('#split-toggle').click();
    await page.waitForTimeout(500);
    for (const id of ['find', 'selection', 'glyphs', 'split']) {
      // The pane is opened and the picture asked for at once, before the pane has drawn its rows.
      const r = await run(`export image ${id}`, id === 'split' ? null : `[data-rail="${id}"]`);
      check(r.name === `stemma-${id}.png`, `${id}, opened: ${r.name ?? r.error}, ${r.r?.width} by ${r.r?.height}`);
      await like(id, sections.find((s) => s.id === id).find, r.bytes);
      if (id === 'glyphs') check(/^Only the glyphs in view/.test(r.r?.note ?? ''), 'the glyph list says it shows only the glyphs in view');
    }
    const many = await page.evaluate(async () => {
      const [m, list] = await Promise.all([import('/src/ui/sectionImage.js'), import('/src/ui/imageSections.js')]);
      const { bytes, ...said } = await m.sectionFile(list.sectionNamed('canvas'), { max: 500 });
      const files = await import('/src/store/zip.js').then((z) => z.unzipTree(bytes));
      const b64 = (b) => { let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
      return { ...said, zip: String.fromCharCode(...bytes.slice(0, 2)), pieces: [...files.values()].map(b64) };
    });
    check(many.fileName === 'stemma-canvas.zip' && many.zip === 'PK' && /^Too high for one picture: 2 in the zip/.test(many.note), `a section too high for one picture: ${many.fileName}, "${many.note}"`);
    const [box] = [await page.locator('#canvas-wrap').boundingBox()];
    let down = 0;
    check(many.pieces.length === 2, `the zip holds ${many.pieces.length} pictures`);
    for (const [i, piece] of many.pieces.entries()) {
      const height = i ? box.height - down : 500;
      const share = await page.evaluate(async ([png, w, h]) => { const i = new Image(); i.src = `data:image/png;base64,${png}`; await i.decode(); const c = Object.assign(document.createElement('canvas'), { width: w * 2, height: h * 2 }); c.getContext('2d').drawImage(i, 0, 0, w * 2, h * 2); return c.toDataURL().split(',')[1]; }, [piece, box.width, height])
        .then(async (png) => wrong(Buffer.from(png, 'base64'), await page.screenshot({ clip: { x: box.x, y: box.y + down, width: box.width, height } }), 0, 2));
      check(share < LIMIT, `piece ${i + 1} of the zip is that part of the section (${(share * 100).toFixed(1)}%)`); // at the size of the screen, so softer
      down += height;
    }
    // A scrolled box: its fixed heading stays, and its rows are the ones in view.
    const scrolledTo = (find, y) => page.locator(find).first().evaluate((e, y) => { let b = e; while (b.scrollHeight <= b.clientHeight + 1 || getComputedStyle(b).overflowY === 'visible') b = b.parentElement; b.scrollTop = y; return b.scrollTop; }, y);
    const glyphs = sections.find((s) => s.id === 'glyphs');
    await page.evaluate(async () => { for (const g of 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmpqrstuwxyz') for (const name of [g, `${g}.alt`]) await window.stemma.run(`edit createGlyph name=${name} -- More glyphs, so that the lists scroll`); });
    await page.setViewportSize({ width: 1400, height: 480 });
    await page.waitForTimeout(500);
    const y = await page.locator(glyphs.find).evaluate((e) => { e.scrollTop = 300; return e.scrollTop; });
    check(y > 100, `the glyph list is scrolled (${y})`);
    await page.waitForTimeout(300);
    const list = await run('export image glyphs');
    await like('glyphs', glyphs.find, list.bytes);
    await headed('the glyph list, scrolled', glyphs.find, '[data-pane="glyphs"] > .pane-head', list.bytes);
    await page.locator('#split-toggle').click();
    for (const [scene, head] of [['table', '#canvas-wrap .scene-table thead th'], ['proof', '#canvas-wrap .proof-bar']]) {
      await run(`scene ${scene}`);
      if (scene === 'proof') await page.locator('#canvas-wrap .proof-bar input').first().fill('Hamburgefonstiv nnoo '.repeat(12));
      await page.evaluate(() => document.activeElement?.blur());
      await page.waitForTimeout(500);
      const at = await scrolledTo(head, 60);
      check(at > 20, `the ${scene} scene is scrolled (${at})`);
      const r = await run('export image window');
      if (!r.bytes) { check(false, `window with the ${scene} scene: ${r.error ?? JSON.stringify(r.r)}`); continue; }
      await like(`window with the ${scene} scene`, 'body', r.bytes);
      await headed(`the ${scene} scene, scrolled`, 'body', head, r.bytes);
    }
    await run('scene letter');
    await page.setViewportSize({ width: 1400, height: 800 });
    await page.waitForTimeout(300);
    const svg = await run('export image canvas --format svg');
    const text = svg.bytes?.toString() ?? '';
    check(svg.name === 'stemma-canvas.svg' && /<path/.test(text) && !/<image|class=/.test(text), `the canvas as SVG: ${svg.name ?? svg.error}, ${text.length} characters`);
    // Where the stage is on the page and not to be seen, no empty file and no error of the browser's.
    const unseen = async (where, id = 'canvas') => { const { error = '' } = await run(`export image ${id} --format svg`); check(/no shapes to give as SVG/.test(error), `with ${where}, the ${id} as SVG is refused: ${error}`); return error; };
    // The steps it names are taken as they are written, and must lead to a drawing: with one half, and with the letter in the half clicked last.
    for (const [where, id, ...lines] of [['the proof scene', 'canvas', 'scene proof'], ['the grid scene', 'canvas', 'scene grid'], ['the table scene', 'canvas', 'scene table'], ['the table beside a letter', 'canvas', 'scene split letter', 'scene focus main', 'scene table', 'scene focus split'], ['a proof in it', 'split', 'scene split proof']]) {
      for (const line of lines) await run(line);
      const steps = [...(await unseen(where, id)).matchAll(/`([^`]+)`/g)].map((m) => m[1]);
      for (const line of steps) await run(line);
      check(steps.length > 0 && /<path/.test((await run(`export image ${id} --format svg`)).bytes?.toString() ?? ''), `and ${steps.join(', ')} leads to the drawing`);
    }
    await run('scene split off');
    const hint = /\((scene [^)]+)\)/.exec((await run('export image split')).error ?? '')?.[1];
    if (hint) await run(hint);
    check(/<path/.test((await run('export image split --format svg')).bytes?.toString() ?? ''), `with no split open, the step it names opens one: ${hint}`);
    await run('scene split off');
    await run('scene focus main');
    await run('scene letter');
    check(/only canvas and split/.test((await run('export image chat --format svg')).error ?? ''), 'the chat as SVG is refused, and says which can');
    check(/Sections: chat/.test((await run('export image toolbar')).error ?? ''), 'an unknown section is refused with the list');
    // The agent asks for one in words: nothing leaves the app until the person's click on its card, and the file is then that of the person's own line.
    let left = 0;
    const count = () => left++;
    page.on('download', count);
    await page.locator('#tab-chat').click();
    const asked = await page.evaluate(() => import('/src/agent/cli.js').then((m) => m.runCommand(window.stemma.session, 'export image canvas', { by: 'agent' })));
    const card = page.locator('#chat .decision.full', { hasText: 'Export a picture: Canvas' });
    await card.waitFor();
    check(left === 0 && /^\$p/.test(asked.proposal), `asked for by the agent, it waits: ${asked.proposal}, ${left} files`);
    // Every message from here on is answered here. The server's recorded answers are shared by the smokes of a CI run, which can use them up, and a
    // message that fails leaves a red line in the chat, which would pass for the red image below, and puts its image back in the box.
    const { turnEvents, toSSE } = await import('../test/support/sse.js');
    await page.route('**/api/messages', (route) => route.fulfill({ contentType: 'text/event-stream', body: toSSE(turnEvents([{ type: 'text', text: 'Done.' }])) }));
    const [given] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), card.getByRole('button', { name: 'Accept and download' }).click()]);
    check(given.suggestedFilename() === 'stemma-canvas.png', `the click hands it over: ${given.suggestedFilename()}`);
    await like('the canvas the agent asked for', '#canvas-wrap', readFileSync(await given.path()));
    await page.waitForFunction(() => window.stemma.session.state.exports.size === 0);
    // The button is in the right pane, which shows one tab: a picture of another tab there shows it for the moment it takes, and goes back.
    const ask = (id) => page.evaluate((line) => import('/src/agent/cli.js').then((m) => m.runCommand(window.stemma.session, line, { by: 'agent' })), `export image ${id}`);
    const tab = () => page.evaluate(() => document.querySelector('.tabs [aria-selected="true"]')?.dataset.tab);
    for (const [id, from, button] of [['changes', 'chat', '#chat .decision.full'], ['problems', 'decisions', '#panel-decisions'], ['chat', 'decisions', '#panel-decisions']]) {
      await page.locator(`#tab-${from}`).click();
      await ask(id);
      const [file] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.locator(button).getByRole('button', { name: 'Accept and download' }).last().click()]);
      check(file.suggestedFilename() === `stemma-${id}.png` && statSync(await file.path()).size > 1000, `${id}, asked for by the agent and accepted in ${from}: ${file.suggestedFilename()}`);
      await page.waitForFunction(() => window.stemma.session.state.exports.size === 0);
      check(await tab() === from, `then ${from} is in view again: ${await tab()}`);
    }
    // One that is not on screen at the click: the card stays, and Problems keeps what was not made.
    await page.locator('#tab-decisions').click();
    await ask('split');
    await page.locator('#panel-decisions').getByRole('button', { name: 'Accept and download' }).click();
    await page.locator('#tab-problems').click();
    await page.locator('#panel-problems', { hasText: 'A picture: Split view was not exported' }).waitFor({ timeout: 5000 }).then(() => check(true, 'a picture that cannot be made is in Problems'), () => check(false, 'a picture that cannot be made is not in Problems'));
    check(await page.evaluate(() => window.stemma.session.state.exports.size) === 1, 'and its card stays');
    await page.evaluate(() => import('/src/agent/cli.js').then((m) => m.runCommand(window.stemma.session, `reject ${[...window.stemma.session.state.exports.keys()][0]}`, { by: 'agent' })));
    await page.waitForTimeout(300);
    page.off('download', count);
    // What the chat and the canvas hold beyond text: an image sent, the same one traced over, and characters no XML file may hold.
    const red = await page.evaluate(() => { const c = Object.assign(document.createElement('canvas'), { width: 300, height: 300 }), x = c.getContext('2d'); x.fillStyle = '#e00000'; x.fillRect(0, 0, 300, 300); return c.toDataURL().split(',')[1]; });
    await page.locator('#chat input[type="file"]').setInputFiles({ name: 'red.png', mimeType: 'image/png', buffer: Buffer.from(red, 'base64') });
    await page.locator('[data-chat-images] .image-thumb').waitFor({ state: 'attached' });
    await page.locator('#tab-chat').click();
    await page.getByLabel('Message the agent').fill('look at this');
    await page.keyboard.press('Enter');
    await page.locator('.image-sent .image-trace').click({ timeout: 15000 });
    await page.waitForTimeout(1500);
    await feed.evaluate((e) => { const p = document.createElement('p'); p.style.fontSize = '17px'; p.textContent = '<b> & "what" does ]]> mean? a bell \u0007, a page \u000c, half a character \ud800'; e.append(p); }); // in a size of its own, so its letters are measured too
    // A font built here is on the page as bytes, and goes along; one the picture cannot have is replaced, at the same width. Each line ends in a red block.
    await page.evaluate(async ([b64]) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), { createBinaryFaceSlot } = await import('/src/ui/binaryFace.js');
      const { family } = await createBinaryFaceSlot().load(bytes, 'sha256:0123456789abcdef0123');
      document.fonts.add(await new FontFace("Kim's own", bytes).load());
      const box = Object.assign(document.createElement('div'), { id: 'faces' });
      for (const [id, face] of [['built', family], ['mono', 'Paper Mono'], ['own', "Kim's own"]]) {
        const p = Object.assign(document.createElement('p'), { id: `face-${id}` });
        p.setAttribute('style', `font: 20px "${face}", serif !important; margin: 0; white-space: nowrap; width: max-content; padding: 4px; background: #fff; color: #000`);
        p.append(id === 'mono' ? 'fill(1) il.jt[1]' : 'HOVH OVHO HVOH OHOV', Object.assign(document.createElement('i'), { style: 'display:inline-block;width:8px;height:8px;background:#e00000' }));
        box.append(p);
      }
      document.querySelector('#chat [data-chat-log]').append(box);
    }, [await built()]);
    await feed.evaluate((e) => { e.scrollTop = e.scrollHeight; });
    const lines = (await run('export image chat')).bytes;
    const lineOf = async (id) => {
      const [f, p] = [await feed.evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y - e.scrollTop }; }), await page.locator(id).boundingBox()];
      return page.evaluate(async ([s, x, y, w, h]) => { const i = new Image(); i.src = `data:image/png;base64,${s}`; await i.decode(); const c = Object.assign(document.createElement('canvas'), { width: w, height: h }); c.getContext('2d').drawImage(i, -x, -y); return c.toDataURL().split(',')[1]; }, [lines.toString('base64'), ...[p.x - f.x, p.y - f.y, p.width, p.height].map((v) => Math.round(v * 2))]).then((s) => Buffer.from(s, 'base64'));
    };
    const redAt = (png) => page.evaluate(async (s) => { const i = new Image(); i.src = `data:image/png;base64,${s}`; await i.decode(); const c = new OffscreenCanvas(i.width, i.height).getContext('2d'); c.drawImage(i, 0, 0); const d = c.getImageData(0, 0, i.width, i.height).data; for (let x = 0; x < i.width; x++) for (let y = 0; y < i.height; y++) { const k = 4 * (y * i.width + x); if (d[k] > 180 && d[k + 1] < 60 && d[k + 2] < 60) return x; } return -1; }, png.toString('base64'));
    const face = await wrong(await lineOf('#face-built'), await page.locator('#face-built').screenshot());
    check(face < 0.2, `a font built here is drawn in its own letters (${(face * 100).toFixed(1)}% differs)`);
    const monoFace = await wrong(await lineOf('#face-mono'), await page.locator('#face-mono').screenshot(), 0, 2); // near: its letters end at a part of a pixel
    check(monoFace < (args.includes('--webkit') ? 0.2 : 0.1), `the editor's monospace is drawn in its own letters (${(monoFace * 100).toFixed(1)}% differs)`);
    // The person's message: a filled bubble, whose "You: " is there for a screen reader only. Its mean colour too, which tells the fill and the ink.
    const bubble = '#chat .msg.user >> nth=-1', [saidPicture, saidScreen] = [await lineOf(bubble), await page.locator(bubble).screenshot()], other = await wrong(saidPicture, saidScreen, 0, 2); // it starts at a part of a pixel
    const mean = (png) => page.evaluate(async (s) => { const i = new Image(); i.src = `data:image/png;base64,${s}`; await i.decode(); const c = new OffscreenCanvas(i.width, i.height).getContext('2d'); c.drawImage(i, 0, 0); const d = c.getImageData(0, 0, i.width, i.height).data, sum = [0, 0, 0]; for (let k = 0; k < d.length; k++) if (k % 4 < 3) sum[k % 4] += d[k]; return sum.map((v) => Math.round((400 * v) / d.length) / 100); }, png.toString('base64'));
    const [there, here] = [await mean(saidPicture), await mean(saidScreen)];
    check(other < 0.2 && there.every((v, k) => Math.abs(v - here[k]) < 4), `a message is the bubble it is on screen (${(other * 100).toFixed(1)}% differs, mean colour ${there.join(' ')}, ${here.join(' ')} on screen)`);
    const [ownPicture, ownScreen] = [await lineOf('#face-own'), await page.locator('#face-own').screenshot()], [ends, ended] = [await redAt(ownPicture), await redAt(ownScreen)];
    check(await wrong(ownPicture, ownScreen, 0, 0) > 0.2, 'a font the picture cannot have is replaced');
    check(ended > 0 && Math.abs(ends - ended) <= 12, `and its line is as wide as on screen (${ends / 2} px, ${ended / 2} on screen)`);
    await feed.evaluate((e) => { e.querySelector('#faces').remove(); const p = document.createElement('p'); p.id = 'emoji'; p.style.fontSize = '40px'; p.textContent = '\u{1F534}'; e.append(p); });
    const reds = (picture) => page.evaluate(async (s) => { const i = new Image(); i.src = `data:image/png;base64,${s}`; await i.decode(); const c = new OffscreenCanvas(i.width, i.height).getContext('2d'); c.drawImage(i, 0, 0); const d = c.getImageData(0, 0, i.width, i.height).data; let n = 0; for (let k = 0; k < d.length; k += 4) if (d[k] > 40 && d[k] > 1.2 * d[k + 1] && d[k] > 1.2 * d[k + 2]) n++; return n; }, picture.toString('base64'));
    const dot = await reds(await page.locator('#emoji').screenshot());
    const noDot = async () => reds((await run('export image chat')).bytes);
    const withDot = await noDot();
    await page.locator('#emoji').evaluate((e) => e.remove());
    check(dot > 500 && withDot - await noDot() > 0.8 * dot, 'an emoji is drawn');
    for (const [id, find] of [['chat', '.image-thumb'], ['canvas', '#canvas-wrap image'], ['window', 'body']]) {
      const r = await run(`export image ${id}`), shown = await reds(await page.locator(find).screenshot());
      const drawn = r.bytes ? await reds(r.bytes) : 0;
      check(shown > 1000 && drawn > 0.8 * shown, `${id}: the image in it is in the picture (${drawn} red pixels, ${shown} on screen) ${r.error ?? ''}`);
    }
    await page.evaluate(() => { const of = HTMLImageElement.prototype; window.kept = of.decode; of.decode = () => Promise.reject(new DOMException('The source image cannot be decoded.', 'EncodingError')); });
    check(/could not draw this section/.test((await run('export image chat')).error ?? ''), 'a picture the browser cannot draw is refused in words');
    await page.evaluate(() => { HTMLImageElement.prototype.decode = window.kept; });
    const traced = (await run('export image canvas --format svg')).bytes?.toString() ?? '';
    check(/<image[^>]*href="data:image\/\w+;base64/.test(traced), `the image traced over is in the SVG too (${/data:image\/\w+/.exec(traced)?.[0] ?? 'no image'})`);
    // Last, since what it says in the chat moves the feed.
    await page.evaluate(() => { window.stemma.chat.deliver('/references 5', { typed: true }); });
    await page.locator('.ref-compare-board [data-return]').waitFor();
    check(/close the reference comparison with Back to editor/.test(await unseen('a reference comparison')), 'and says how to close it');
    await page.locator('.ref-compare-board [data-return]').click();
    check((await run('export image canvas --format svg')).bytes?.toString() === traced, 'and the same drawing as before once it is closed');

    await page.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+k`);
    await page.locator('#cmdk-input').fill('picture of the canvas');
    const [picked] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }).catch(() => null), page.keyboard.press('Enter')]);
    check(picked?.suggestedFilename() === 'stemma-canvas.png', '⌘K, "picture of the canvas", Enter: hands over the picture');
    check(elsewhere.length === 0, `nothing asked from another address (${elsewhere.join(', ') || 'none'})`);
  } catch (e) { check(false, e.stack); } finally { await browser.close(); }
  process.exit(failed ? 1 : 0);
})();
