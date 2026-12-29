#!/usr/bin/env node
// Browser check of OTF and TTF export. Needs Playwright with Chromium (not a
// dependency of this repo). Start the server first: npm start
//   node scripts/export-smoke.cjs [url] [outDir]      SMOKE_BROWSER=webkit or firefox runs it in that one
// Checks: the header's Stemma > Export menu lists OpenType and TrueType; a
// click downloads a zip of one font per master, built in the store worker; an
// TrueType export of Bold by the agent holds a proposal that writes nothing
// until "Accept and download" is clicked; and Chromium itself loads each font
// with the FontFace API and lays text out with its advance widths; the menu
// lists the variable font, and Chromium lays "nov" out with the variable font
// at each master's weight with that master's advance widths, and the ink of an
// "n" is that of the master's own outline, for the TrueType one and for the
// one with CFF2 outlines, each packed for a website as well (WOFF2), which the
// window's check box gives too. The downloaded files are left in outDir for scripts/check-fonts.py.

const { [process.env.SMOKE_BROWSER ?? 'chromium']: engine } = require('playwright');
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

(async () => {
  const url = process.argv[2] ?? 'http://localhost:5173/';
  const out = process.argv[3] ?? '/tmp/stemma-export-smoke';
  mkdirSync(out, { recursive: true });
  // A profile on disk: WebKit gives a private window no file storage, and so no project to export.
  const profile = mkdtempSync(join(tmpdir(), 'stemma-export-smoke-'));
  const browser = await engine.launchPersistentContext(profile, { viewport: { width: 1400, height: 860 }, acceptDownloads: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const fail = (msg) => { console.error('FAIL', msg); process.exitCode = 1; };
  await page.goto(url);
  await page.waitForFunction(() => window.stemma?.files);

  // The header menu: Export… opens on OpenType (.otf), and Export is the person's click, so it downloads at once.
  await page.click('summary.brand');
  await page.click('[data-act="show-export"]');
  const labels = await page.$$eval('[data-act="formats"] label > span', (bs) => bs.map((b) => String(b.firstChild?.textContent).trim()));
  if (!labels.includes('OpenType (.otf)') || !labels.includes('TrueType (.ttf)')) fail(`menu: ${labels}`);
  else console.log(`ok menu: ${labels.join(', ')}`);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-act="export-form"] [type="submit"]')]);
  const zipPath = join(out, dl.suggestedFilename());
  await dl.saveAs(zipPath);
  console.log(`ok header export downloaded ${dl.suggestedFilename()}`);

  // The check box packs the same choice for a website, and is there for a font format alone.
  await page.click('summary.brand');
  await page.click('[data-act="show-export"]');
  await page.check('[name="stemma-format"][value="ufo"]');
  if (!await page.isDisabled('[data-act="export-web"]')) fail('"For a website" can be chosen for the UFO zip');
  await page.check('[name="stemma-format"][value="variable"]');
  await page.check('[data-act="export-web"]');
  await page.screenshot({ path: join(out, 'export-window.png') });
  const [web] = await Promise.all([page.waitForEvent('download'), page.click('[data-act="export-form"] [type="submit"]')]);
  if (!/-VF\.woff2$/.test(web.suggestedFilename())) fail(`the check box gave ${web.suggestedFilename()}`);
  else console.log(`ok the check box gives ${web.suggestedFilename()}`);

  // The agent's export is held (a person's own line is not, src/core/policy.js); nothing downloads until the person accepts.
  let downloaded = false;
  page.on('download', () => { downloaded = true; });
  const p = await page.evaluate(() => stemma.session.asAgent(() => stemma.tools.project({ action: 'export', format: 'ttf', only: 'Bold' })));
  await page.waitForTimeout(300);
  if (!/^\$p\d+$/.test(p.proposal) || downloaded) fail(`proposal: ${JSON.stringify(p)} downloaded=${downloaded}`);
  else console.log(`ok the agent's export of Bold held as ${p.proposal}: ${p.fonts.join(', ')}`);
  // The held export waits in the Decisions tab.
  await page.click('#tab-decisions');
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.click(`[data-accept-export="${p.proposal}"]`)]);
  await dl2.saveAs(join(out, dl2.suggestedFilename()));
  console.log(`ok Accept and download: ${dl2.suggestedFilename()}`);

  // Chromium loads every master in both formats and measures "nov" with it.
  const report = await page.evaluate(async () => {
    const res = [];
    for (const format of ['otf', 'ttf']) {
      const r = await stemma.files.store.exportFile({ projectId: stemma.session.font.project.manifest.id, format, options: { only: 'Light' } });
      const face = new FontFace(`Smoke-${format}`, r.bytes);
      await face.load();
      document.fonts.add(face);
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.font = `1000px "Smoke-${format}"`;
      const width = ctx.measureText('nov').width;
      const font = stemma.session.font;
      const m = font.masters.find((x) => x.name === 'Light');
      const want = ['n', 'o', 'v'].reduce((s, g) => s + Math.round(font.glyphs[g].layers[m.id].width), 0) * (1000 / font.unitsPerEm);
      res.push({ format, status: face.status, width, want, file: r.fileName, bytes: [...r.bytes] });
    }
    return res;
  });
  for (const r of report) {
    writeFileSync(join(out, r.file), Buffer.from(r.bytes));
    if (r.status !== 'loaded' || Math.abs(r.width - r.want) > 0.5) fail(`${r.format}: ${r.status}, "nov" ${r.width} wide, want ${r.want}`);
    else console.log(`ok Chromium loads ${r.file}: "nov" at 1000 px is ${r.width} px, the advance widths say ${r.want}`);
  }
  // The variable font: one file, and at each master's wght Chromium's widths are that master's.
  // A font with no outlines has the right widths too, so the ink is measured against the master's outline on the same canvas.
  for (const [format, woff2] of [['variable', false], ['variable-otf', false], ['variable', true], ['variable-otf', true]]) {
  if (!labels.includes(`Variable font (${format === 'variable' ? '.ttf' : '.otf'})`)) fail(`menu has no ${format}: ${labels}`);
  const vf = await page.evaluate(async ({ format, woff2 }) => {
    const r = await stemma.files.store.exportFile({ projectId: stemma.session.font.project.manifest.id, format, options: { woff2 } });
    const family = `Smoke-${format}${woff2 ? '-web' : ''}`, face = new FontFace(family, r.bytes);
    await face.load();
    document.fonts.add(face);
    const font = stemma.session.font;
    const canvas = Object.assign(document.createElement('canvas'), { width: 1200, height: 1200 }), ctx = canvas.getContext('2d', { willReadFrequently: true });
    document.body.append(canvas);
    const inkOf = (draw) => {
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, 1200, 1200); draw();
      const { data } = ctx.getImageData(0, 0, 1200, 1200);
      let sum = 0;
      for (let i = 3; i < data.length; i += 4) sum += data[i];
      return Math.round(sum / 255);
    };
    /** The master's outline as the canvas draws it: nodes, with two handles between them where the segment is a curve. */
    const outline = (layer) => {
      const path = new Path2D();
      for (const { points } of layer.paths) {
        const from = points.findIndex((p) => p.kind === 'node'), ring = [...points.slice(from), ...points.slice(0, from + 1)];
        path.moveTo(ring[0].x, ring[0].y);
        for (let i = 1; i < ring.length; i++) {
          if (ring[i].kind === 'node') path.lineTo(ring[i].x, ring[i].y);
          else { path.bezierCurveTo(ring[i].x, ring[i].y, ring[i + 1].x, ring[i + 1].y, ring[i + 2].x, ring[i + 2].y); i += 2; }
        }
        path.closePath();
      }
      return path;
    };
    const rows = font.masters.map((m) => {
      const span = Object.assign(document.createElement('span'), { textContent: 'nov' });
      span.style.cssText = `font: 1000px "${family}"; font-variation-settings: "wght" ${m.location.wght}; white-space: pre; position: absolute;`;
      document.body.append(span);
      const width = span.getBoundingClientRect().width;
      span.remove();
      canvas.style.fontVariationSettings = `"wght" ${m.location.wght}`;
      const ink = inkOf(() => { ctx.font = `1000px "${family}"`; ctx.fillText('n', 50, 900); });
      const drawn = inkOf(() => { ctx.setTransform(1000 / font.unitsPerEm, 0, 0, -1000 / font.unitsPerEm, 50, 900); ctx.fill(outline(font.glyphs.n.layers[m.id]), 'nonzero'); });
      const want = ['n', 'o', 'v'].reduce((s, g) => s + Math.round(font.glyphs[g].layers[m.id].width), 0) * (1000 / font.unitsPerEm);
      return { master: m.name, wght: m.location.wght, width, want, ink, drawn };
    });
    canvas.remove();
    return { status: face.status, file: r.fileName, rows, bytes: [...r.bytes] };
  }, { format, woff2 });
  // Both flavours packed have one name, so the second is kept under its format's.
  writeFileSync(join(out, woff2 ? `${format}-${vf.file}` : vf.file), Buffer.from(vf.bytes));
  if (woff2 !== (Buffer.from(vf.bytes.slice(0, 4)).toString('latin1') === 'wOF2') || woff2 !== vf.file.endsWith('.woff2')) fail(`${format}: ${vf.file} is ${woff2 ? 'not ' : ''}a WOFF2 font`);
  for (const r of vf.rows) {
    // WebKit on a Mac draws text about 1.5% heavier than the same outline, a plain font as much as a packed one.
    if (vf.status !== 'loaded' || Math.abs(r.width - r.want) > 0.5) fail(`${format} ${r.master}: ${vf.status}, "nov" ${r.width} wide, want ${r.want}`);
    else console.log(`ok ${process.env.SMOKE_BROWSER ?? 'chromium'} loads ${vf.file} at wght ${r.wght}: "nov" is ${r.width} px, ${r.master}'s advance widths say ${r.want}`);
    if (!r.drawn || Math.abs(r.ink - r.drawn) > r.drawn * (process.env.SMOKE_BROWSER === 'webkit' ? 0.03 : 0.005)) fail(`${format} ${r.master}: an "n" has ${r.ink} px of ink, its outline ${r.drawn}`);
    else console.log(`ok ${vf.file} at wght ${r.wght}: an "n" has ${r.ink} px of ink, ${r.master}'s outline ${r.drawn}`);
  }
  }
  await page.screenshot({ path: join(out, 'export-menu.png') });
  if (errors.length) fail(`page errors: ${errors.join(' | ')}`);
  await browser.close();
  rmSync(profile, { recursive: true, force: true });
})();
