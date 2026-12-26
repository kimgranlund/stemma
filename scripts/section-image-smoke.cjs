#!/usr/bin/env node
// Pictures of the app's sections (issue #1091): `export image chat` hands over a PNG that looks like the section, the whole
// of it where it scrolls, and `export image canvas --format svg` its shapes. Needs a server in replay mode: npm start -- --replay gateway/replay
//   node scripts/section-image-smoke.cjs [url] [--webkit]
// Every section of the list exports or says what to open, and each picture is held against the section on screen; the chat's is as
// high as the whole feed; an image sent and one traced over are in it; the page is as it was afterwards, and nothing is asked
// from another address.

const { readFileSync } = require('node:fs');
const playwright = require('playwright');

const args = process.argv.slice(2);
const url = args.find((a) => /^https?:/.test(a)) ?? 'http://localhost:5173/';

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
    // A font of the system: WebKit draws none the person installed in an SVG image, so there the letters would differ (sectionImage.js, closer).
    await page.addStyleTag({ content: '*, *::before, *::after { font-family: Menlo, monospace !important; }' });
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
      ].map((p, i, all) => (i ? p : Promise.race([p, all[1].then((x) => (x.error ? null : p))]))));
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
        const cx = (i >> 2) % w, cy = Math.floor((i >> 2) / w);
        for (let r = Math.max(0, cy - near); r <= Math.min(h - 1, cy + near); r++) for (let c = Math.max(0, cx - near); c <= Math.min(w - 1, cx + near); c++) if (far(m, i, n, 4 * (r * w + c)) <= 90) return false;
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
    const svg = await run('export image canvas --format svg');
    const text = svg.bytes?.toString() ?? '';
    check(svg.name === 'stemma-canvas.svg' && /<path/.test(text) && !/<image|class=/.test(text), `the canvas as SVG: ${svg.name ?? svg.error}, ${text.length} characters`);
    check(/only canvas and split/.test((await run('export image chat --format svg')).error ?? ''), 'the chat as SVG is refused, and says which can');
    check(/Sections: chat/.test((await run('export image toolbar')).error ?? ''), 'an unknown section is refused with the list');
    // What the chat and the canvas hold beyond text: an image sent, the same one traced over, and characters no XML file may hold.
    const red = await page.evaluate(() => { const c = Object.assign(document.createElement('canvas'), { width: 300, height: 300 }), x = c.getContext('2d'); x.fillStyle = '#e00000'; x.fillRect(0, 0, 300, 300); return c.toDataURL().split(',')[1]; });
    await page.locator('#chat input[type="file"]').setInputFiles({ name: 'red.png', mimeType: 'image/png', buffer: Buffer.from(red, 'base64') });
    await page.locator('[data-chat-images] .image-thumb').waitFor({ state: 'attached' });
    await page.locator('#tab-chat').click();
    await page.getByLabel('Message the agent').fill('look at this');
    await page.keyboard.press('Enter');
    await page.locator('.image-sent .image-trace').click({ timeout: 15000 });
    await page.waitForTimeout(1500);
    await feed.evaluate((e) => { const p = document.createElement('p'); p.textContent = 'a bell \u0007, a page \u000c, half a character \ud800'; e.append(p); });
    const reds = (picture) => page.evaluate(async (s) => { const i = new Image(); i.src = `data:image/png;base64,${s}`; await i.decode(); const c = new OffscreenCanvas(i.width, i.height).getContext('2d'); c.drawImage(i, 0, 0); const d = c.getImageData(0, 0, i.width, i.height).data; let n = 0; for (let k = 0; k < d.length; k += 4) if (d[k] > 40 && d[k] > 1.2 * d[k + 1] && d[k] > 1.2 * d[k + 2]) n++; return n; }, picture.toString('base64'));
    for (const [id, find] of [['chat', '.image-thumb'], ['canvas', '#canvas-wrap image'], ['window', 'body']]) {
      const r = await run(`export image ${id}`), shown = await reds(await page.locator(find).screenshot());
      const drawn = r.bytes ? await reds(r.bytes) : 0;
      check(shown > 1000 && drawn > 0.8 * shown, `${id}: the image in it is in the picture (${drawn} red pixels, ${shown} on screen) ${r.error ?? ''}`);
    }
    const traced = (await run('export image canvas --format svg')).bytes?.toString() ?? '';
    check(/<image[^>]*href="data:image\/\w+;base64/.test(traced), `the image traced over is in the SVG too (${/data:image\/\w+/.exec(traced)?.[0] ?? 'no image'})`);

    await page.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+k`);
    await page.locator('#cmdk-input').fill('picture of the canvas');
    const [picked] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }).catch(() => null), page.keyboard.press('Enter')]);
    check(picked?.suggestedFilename() === 'stemma-canvas.png', '⌘K, "picture of the canvas", Enter: hands over the picture');
    check(elsewhere.length === 0, `nothing asked from another address (${elsewhere.join(', ') || 'none'})`);
  } catch (e) { check(false, e.stack); } finally { await browser.close(); }
  process.exit(failed ? 1 : 0);
})();
