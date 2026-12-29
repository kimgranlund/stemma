// Draws src/ui/share-card.png, the picture a shared link shows, from src/ui/product.json and the logo of the design guide.
// Needs Playwright, as the smokes do: NODE_PATH=<a folder with it>/node_modules node scripts/make-share-card.cjs

const { chromium } = require('playwright');
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

(async () => {
  const { cardPage, signed, CARD, SIZE } = await import('./share-card.mjs');
  const root = join(__dirname, '..'), product = JSON.parse(readFileSync(join(root, 'src/ui/product.json'), 'utf8'));
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: SIZE });
    await page.setContent(cardPage(product));
    if (!await page.evaluate(async () => { await document.fonts.ready; return document.fonts.check('500 40px "Paper Mono"') && [...document.fonts].every((f) => f.status === 'loaded'); })) throw new Error('Paper Mono did not load');
    writeFileSync(join(root, CARD), signed(await page.screenshot(), product));
    console.log(`wrote ${CARD}`);
  } finally { await browser.close(); }
})().catch((err) => { console.error(err); process.exitCode = 1; });
