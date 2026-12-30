// Takes the README's four pictures again from the running app, one for each entry of `pictures` in src/ui/product.json.
// Needs Playwright, as the smokes do. It starts its own server, which replays the recorded chat, so it uses no key:
//   node scripts/make-readme-pictures.cjs            (PICTURE_PORT to use a port other than 5184)

const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const root = join(__dirname, '..'), port = process.env.PICTURE_PORT ?? '5184', url = `http://127.0.0.1:${port}/`;
const ROUNDER = 'edit setTension segments=["s10","s16"] tension=0.55 --glyph n --master Light --propose -- Rounder shoulder';

/** How each picture is posed, and the part of the page it shows (the whole page when none is named); `height` is the window's.
 * `says` is text the chat must show and `holds` what must be true of the page, or no picture is taken. */
const POSES = {
  'docs/screen.png': { run: ['view --pane glyphs', ROUNDER], says: 'Rounder shoulder' },
  'docs/editor.png': { run: [ROUNDER], shows: '#canvas-wrap', says: 'Rounder shoulder', height: 560 },
  'docs/ink-traps.png': { run: ['master Bold', 'glyph v', "apply inkTrap 'v / all >> corner[concave]' --depth 0.5stem --aperture 0.5stem"], holds: () => (window.stemma.session.font.glyphs.v.layers['m-bold'].treatments ?? []).length > 0, shows: '#canvas-wrap', height: 560 },
  // The recording first asks which half; the picture is the answer to that, and the point the agent then adds.
  'docs/chat.png': { asks: ["add a point in the middle of the n's shoulder", 'a point on the right half of the outer shoulder'], says: 'I added a point halfway', shows: '#right-pane', height: 780 },
};

(async () => {
  const wanted = Object.keys(JSON.parse(readFileSync(join(root, 'src/ui/product.json'), 'utf8')).pictures);
  const odd = [...wanted.filter((f) => !(f in POSES)), ...Object.keys(POSES).filter((f) => !wanted.includes(f))];
  if (odd.length) throw new Error(`src/ui/product.json and this script name different pictures: ${odd.join(', ')}`);
  const server = spawn(process.execPath, ['scripts/serve.mjs', '--port', port, '--replay', 'gateway/replay'], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    await new Promise((ok, no) => {
      server.once('exit', () => no(new Error(`the server stopped: is port ${port} taken?`)));
      server.stdout.on('data', (d) => { if (String(d).includes(port)) ok(undefined); });
    });
    const browser = await chromium.launch();
    try {
      for (const [file, pose] of Object.entries(POSES)) {
        // A context of its own: no saved project, no saved panes, the sample font.
        const page = await (await browser.newContext({ viewport: { width: 1280, height: pose.height ?? 800 }, deviceScaleFactor: 2, colorScheme: 'light' })).newPage();
        await page.goto(url);
        await page.waitForFunction(() => window.stemma?.chat);
        for (const line of pose.run ?? []) await page.evaluate((l) => window.stemma.run(l), line);
        for (const [i, text] of (pose.asks ?? []).entries()) {
          await page.fill('#chat textarea', text);
          await page.press('#chat textarea', 'Enter');
          await page.waitForFunction((n) => document.querySelectorAll('#chat .msg.user').length === n && !document.getElementById('chat').classList.contains('busy'), i + 1);
        }
        if (pose.says) await page.waitForSelector(`#chat :text("${pose.says}")`);
        if (pose.holds && !await page.evaluate(pose.holds)) throw new Error(`${file}: the page does not show what the picture is of`);
        await page.click('#fit');
        await page.mouse.move(0, 0);
        await page.evaluate(async () => { await document.fonts.ready; /** @type {HTMLElement} */ (document.activeElement)?.blur(); });
        await page.waitForTimeout(400);
        writeFileSync(join(root, file), await (pose.shows ? page.locator(pose.shows) : page).screenshot());
        console.log(`wrote ${file}`);
      }
    } finally { await browser.close(); }
  } finally { server.kill(); }
})().catch((err) => { console.error(err); process.exitCode = 1; });
