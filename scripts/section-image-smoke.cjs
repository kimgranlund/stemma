#!/usr/bin/env node
// Pictures of the app's sections (issue #1091): `export image chat` hands over a PNG that looks like the section, the whole
// of it where it scrolls, and `export image canvas --format svg` its shapes. Needs a server in replay mode: npm start -- --replay gateway/replay
//   node scripts/section-image-smoke.cjs [url] [--webkit]
// Every section of the list exports or says what to open; the chat's picture is as high as the whole feed, with its last
// message on it; the page is as it was afterwards, and nothing is asked from another address.

const { readFileSync } = require('node:fs');
const playwright = require('playwright');

const args = process.argv.slice(2);
const url = args.find((a) => /^https?:/.test(a)) ?? 'http://localhost:5173/';

(async () => {
  const browser = await playwright[args.includes('--webkit') ? 'webkit' : 'chromium'].launch();
  let failed = false;
  const check = (ok, msg) => { console.log(ok ? 'ok' : 'FAIL', msg); if (!ok) failed = true; };
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 800 }, colorScheme: args.includes('--dark') ? 'dark' : 'light' });
    page.on('pageerror', (e) => check(false, e.message));
    const elsewhere = [];
    page.on('request', (r) => { if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== new URL(url).origin) elsewhere.push(r.url()); });
    await page.goto(url);
    await page.waitForFunction(() => window.stemma?.session);
    for (const text of ['/check', '/metrics', '/status', '/check', '/metrics']) {
      await page.getByLabel('Message the agent').fill(text);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(400);
    }
    /** Run a line as the person types it: what it answers, and the file it hands over. */
    const run = async (line) => {
      const [file, said] = await Promise.all([
        page.waitForEvent('download', { timeout: 15000 }).catch(() => null),
        page.evaluate((l) => import('/src/agent/cli.js').then((m) => m.runCommand(window.stemma.session, l)).then((r) => ({ r }), (e) => ({ error: e.message })), line),
      ].map((p, i, all) => (i ? p : Promise.race([p, all[1].then((x) => (x.error ? null : p))]))));
      return { ...said, name: file?.suggestedFilename(), bytes: file && readFileSync(await file.path()) };
    };
    /** The share of pixels that differ clearly between two PNGs of one size. */
    const differs = (a, b) => page.evaluate(async (two) => {
      const [x, y] = await Promise.all(two.map(async (s) => { const i = new Image(); i.src = `data:image/png;base64,${s}`; await i.decode(); return i; }));
      const w = Math.min(x.width, y.width), h = Math.min(x.height, y.height);
      const px = (i) => { const c = new OffscreenCanvas(w, h).getContext('2d'); c.drawImage(i, 0, 0, w, h); return c.getImageData(0, 0, w, h).data; };
      const p = px(x), q = px(y);
      let n = 0;
      for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]) > 120) n++;
      return { share: n / (w * h), size: [x.width, x.height, y.width, y.height] };
    }, [a, b].map((x) => x.toString('base64')));

    const sections = await page.evaluate(() => import('/src/ui/imageSections.js').then((m) => m.IMAGE_SECTIONS));
    for (const s of sections) check(await page.locator(s.find).count() === 1, `${s.id}: its element is on the page once`);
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
    const end = await feed.screenshot();
    const tail = await page.evaluate(async ([png, h]) => {
      const i = new Image(); i.src = `data:image/png;base64,${png}`; await i.decode();
      const c = Object.assign(document.createElement('canvas'), { width: i.width / 2, height: h });
      c.getContext('2d').drawImage(i, 0, h - i.height / 2, i.width / 2, i.height / 2);
      return c.toDataURL().split(',')[1];
    }, [chat.bytes.toString('base64'), seen]);
    const same = await differs(Buffer.from(tail, 'base64'), end);
    check(same.share < 0.03, `the end of the chat looks as on screen (${(same.share * 100).toFixed(2)}% of the pixels differ)`);
    const blank = await differs(Buffer.from(tail, 'base64'), await page.locator('#canvas-wrap').screenshot());
    check(blank.share > 0.03, `that comparison tells another picture apart (${(blank.share * 100).toFixed(2)}%)`);

    for (const s of sections.filter((x) => x.id !== 'chat')) {
      const shown = await page.locator(s.find).isVisible();
      const r = await run(`export image ${s.id}`);
      if (!shown) { check(!r.name && r.error?.includes(s.open), `${s.id}, not on screen: ${r.error}`); continue; }
      const near = r.bytes && r.name.endsWith('.png') && await page.locator(s.find).screenshot().then((shot) => differs(r.bytes, shot));
      check(r.name === `stemma-${s.id}.png`, `${s.id}: ${r.name ?? r.error}${near ? `, ${near.size.join(' ')}` : ''}`);
      if (s.asSeen || s.id === 'canvas') check(await page.evaluate(async ([a, b]) => {
        const [x, y] = await Promise.all([a, b].map(async (t) => { const i = new Image(); i.src = `data:image/png;base64,${t}`; await i.decode(); return i; }));
        const w = 700, h = 400, px = (i) => { const c = new OffscreenCanvas(w, h).getContext('2d'); c.drawImage(i, 0, 0, w, h); return c.getImageData(0, 0, w, h).data; };
        const p = px(x), q = px(y); let n = 0;
        for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]) > 120) n++;
        return n / (w * h) < 0.03;
      }, [r.bytes.toString('base64'), (await page.locator(s.find).screenshot()).toString('base64')]), `${s.id} looks as on screen`);
    }
    for (const tab of ['decisions', 'changes', 'problems']) {
      await page.locator(`#tab-${tab}`).click();
      const r = await run(`export image ${tab}`);
      check(r.name === `stemma-${tab}.png`, `${tab}, opened: ${r.name ?? r.error}`);
    }
    await page.evaluate(() => { const s = window.stemma.session; s.canvas.setSelection(s.font.glyphs.n.layers[s.state.master].paths[0].points.slice(0, 3).map((p) => p.id)); });
    await page.locator('#split-toggle').click();
    await page.waitForTimeout(500);
    for (const id of ['find', 'selection', 'split']) {
      if (id !== 'split') await page.locator(`[data-rail="${id}"]`).click();
      const r = await run(`export image ${id}`);
      check(r.name === `stemma-${id}.png`, `${id}, opened: ${r.name ?? r.error}, ${r.r?.width} by ${r.r?.height}`);
    }
    const many = await page.evaluate(async () => {
      const [m, list] = await Promise.all([import('/src/ui/sectionImage.js'), import('/src/ui/imageSections.js')]);
      const { bytes, ...said } = await m.sectionFile(list.sectionNamed('canvas'), { max: 500 });
      return { ...said, zip: String.fromCharCode(...bytes.slice(0, 2)) };
    });
    check(many.fileName === 'stemma-canvas.zip' && many.zip === 'PK' && /^Too high for one picture: 2 in the zip/.test(many.note), `a section too high for one picture: ${many.fileName}, "${many.note}"`);
    const svg = await run('export image canvas --format svg');
    const text = svg.bytes?.toString() ?? '';
    check(svg.name === 'stemma-canvas.svg' && /<path/.test(text) && !/<image|class=/.test(text), `the canvas as SVG: ${svg.name ?? svg.error}, ${text.length} characters`);
    check(/only canvas and split/.test((await run('export image chat --format svg')).error ?? ''), 'the chat as SVG is refused, and says which can');
    check(/Sections: chat/.test((await run('export image toolbar')).error ?? ''), 'an unknown section is refused with the list');
    await page.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+k`);
    await page.locator('#cmdk-input').fill('picture of the canvas');
    const [picked] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }).catch(() => null), page.keyboard.press('Enter')]);
    check(picked?.suggestedFilename() === 'stemma-canvas.png', '⌘K, "picture of the canvas", Enter: hands over the picture');
    check(elsewhere.length === 0, `nothing asked from another address (${elsewhere.join(', ') || 'none'})`);
  } catch (e) { check(false, e.stack); } finally { await browser.close(); }
  process.exit(failed ? 1 : 0);
})();
