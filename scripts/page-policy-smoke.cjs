#!/usr/bin/env node
// What a page may run, in the browser (scripts/page-policy.mjs; docs/design/model-gateway.md, "What a page may run"). Needs a
// server in replay mode: npm start -- --replay gateway/replay
//   node scripts/page-policy-smoke.cjs [url] [--webkit | --firefox]
// Scripts put in the page the way a value that was not escaped would put them do not run, in the app and in the design guide;
// without the policy the same ones do, so the check can fail. The app still exports a web font, also where the store runs on the page, plays a chat turn and draws a
// picture of itself, and no page is refused anything it asks for by itself.

const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const playwright = require('playwright');

const args = process.argv.slice(2);
const url = args.find((a) => /^https?:/.test(a)) ?? 'http://localhost:5173/';
const engine = args.includes('--webkit') ? 'webkit' : args.includes('--firefox') ? 'firefox' : 'chromium';

/** Every way markup can carry a script. Each adds its name to window.ran. */
const PLANTS = {
  handler: '<img src="no-such.png" onerror="ran.push(\'handler\')">',
  drawing: '<svg><image href="no-such.png" onerror="ran.push(\'drawing\')"></image></svg>',
  link: '<a href="javascript:void ran.push(\'link\')">link</a>',
  frame: '<iframe srcdoc="<script>parent.ran.push(\'frame\')</script>"></iframe>',
};

(async () => {
  // A profile on disk: WebKit gives a private window no file storage, and so no project to export.
  const profile = mkdtempSync(join(tmpdir(), 'stemma-policy-smoke-'));
  const browser = await playwright[engine].launchPersistentContext(profile, { viewport: { width: 1280, height: 800 } });
  let failed = false;
  const check = (ok, msg) => { console.log(ok ? 'ok' : 'FAIL', msg); if (!ok) failed = true; };
  try {
    for (const path of ['', 'design-system/', 'design-system/editors.html', 'design-system/key-sample.html']) for (const kept of [true, false]) {
      if (path && !kept) continue; // the app alone shows that the plants work
      const page = await browser.newPage();
      page.on('pageerror', (e) => check(false, `${path || 'the app'}: ${e.message}`));
      await page.addInitScript(() => {
        window.ran = []; window.refused = [];
        document.addEventListener('securitypolicyviolation', (e) => window.refused.push(`${e.effectiveDirective} ${e.blockedURI} ${e.sourceFile}:${e.lineNumber}`));
      });
      if (!kept) await page.route((u) => u.href === url, async (route) => {
        const response = await route.fetch(), html = await response.text();
        await route.fulfill({ response, body: html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '') });
      });
      await page.goto(url + path);
      if (!path) await page.waitForFunction(() => window.stemma?.session?.font && window.stemma?.files && window.stemma?.chat);
      await page.waitForTimeout(1500);
      const name = path || 'the app';
      if (!path && kept) {
        // Two recorded answers, one that calls a tool and one that ends the turn. The server plays its recording once, in turn, and the smokes
        // before this one leave it anywhere, so they are given here; the page asks for them as ever, and its policy is asked before they are.
        const turns = ['001', '007'].map((n) => readFileSync(join(__dirname, '..', 'gateway', 'replay', `${n}.sse`), 'utf8'));
        await page.route((u) => u.pathname === '/api/messages', (route) => route.fulfill({ contentType: 'text/event-stream', body: turns.shift() ?? '' }));
        await page.evaluate(() => { void window.stemma.chat.send("add a point in the middle of the n's shoulder"); });
        await page.waitForFunction(() => window.stemma.chat.messages.length > 1 && !window.stemma.chat.busy, null, { timeout: 30000 });
        const blocks = await page.evaluate(() => window.stemma.chat.messages.flatMap((m) => Array.isArray(m.content) ? m.content.map((b) => b.type) : []));
        check(blocks.includes('tool_result'), `a chat turn plays (${[...new Set(blocks)].join(', ')})`);
        // As the File menu exports: through the store's worker, where the encoder may make its code.
        const packed = await page.evaluate(async () => {
          await window.stemma.session.files.save();
          const r = await window.stemma.files.store.exportFile({ projectId: window.stemma.session.font.project.manifest.id, format: 'variable', options: { woff2: true } });
          return `${r.fileName} ${new TextDecoder().decode(r.bytes.slice(0, 4))}`;
        }).catch((e) => String(e));
        check(/\.woff2 wOF2$/.test(packed), `a web font is exported (${packed})`);
        const picture = await page.evaluate(async () => {
          const [{ sectionFile }, { IMAGE_SECTIONS }] = await Promise.all([import('/src/ui/sectionImage.js'), import('/src/ui/imageSections.js')]);
          const { fileName, bytes } = await sectionFile(IMAGE_SECTIONS.find((s) => s.id === 'glyphs'));
          return `${fileName} ${bytes.length}`;
        }).catch((e) => String(e));
        check(Number(picture.split(' ')[1]) > 1000, `a picture of a section is drawn (${picture} bytes)`);
      }
      const before = await page.evaluate(() => window.refused);
      check(!before.length, `${name}${kept ? '' : ', without the policy'}: nothing it asks for is refused ${before.length ? JSON.stringify(before) : ''}`);
      await page.evaluate((plants) => {
        const div = document.createElement('div');
        div.innerHTML = Object.values(plants).join('');
        document.body.append(div);
        div.querySelector('a').click();
      }, PLANTS);
      await page.waitForTimeout(800);
      const { ran, refused } = await page.evaluate(() => ({ ran: window.ran, refused: window.refused.length }));
      if (kept) check(!ran.length && refused >= 3, `${name}: scripts planted in it do not run (${refused} refused${ran.length ? `, ran: ${ran}` : ''})`);
      else check(Object.keys(PLANTS).every((p) => ran.includes(p)), `without the policy every one of them runs (${ran})`);
      await page.close();
    }
    // Where the store has no worker it runs on the page, and there the encoder gets a worker of its own.
    const page = await browser.newPage();
    await page.addInitScript(() => {
      window.refused = [];
      document.addEventListener('securitypolicyviolation', (e) => window.refused.push(e.effectiveDirective));
      const { Worker } = window;
      window.Worker = function (at, opts) { if (String(at).includes('storeWorker')) throw new Error('no worker for the store'); return new Worker(at, opts); };
    });
    await page.goto(url);
    await page.waitForFunction(() => window.stemma?.session?.font && window.stemma?.files);
    const packed = await page.evaluate(async () => {
      await window.stemma.session.files.save();
      const r = await window.stemma.files.store.exportFile({ projectId: window.stemma.session.font.project.manifest.id, format: 'variable', options: { woff2: true } });
      return `${r.fileName} ${new TextDecoder().decode(r.bytes.slice(0, 4))} ${window.refused.length} refused`;
    }).catch((e) => String(e));
    check(/\.woff2 wOF2 0 refused$/.test(packed), `with the store on the page, a web font is exported (${packed})`);
  } finally { await browser.close(); rmSync(profile, { recursive: true, force: true }); }
  console.log(failed ? 'page policy: failed' : 'page policy: passed');
  process.exitCode = failed ? 1 : 0;
})();
