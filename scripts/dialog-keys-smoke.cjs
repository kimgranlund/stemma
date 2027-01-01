#!/usr/bin/env node
// Keys while a dialog covers the canvas (issue #1128; docs/design/bezier-editor-spec.md, 26 December 2026): no key
// changes the font, the selection, the tool or a path the Pen is drawing. No unit test has a real modal dialog.
// Needs a server in replay mode: npm start -- --replay gateway/replay
//   node scripts/dialog-keys-smoke.cjs [url] [--webkit]
// For each dialog, with the focus on a button in it, on its text (a real click) and on the page: every kind of canvas
// key, with points selected and with a Pen path begun. The keys that would leave the page or undo behind the dialog must
// be kept from the browser. The key that closes a dialog, held down, goes no
// further. With no dialog the keys work. Last, undo and redo in the text fields of a dialog (issue #1132), typed in or not:
// they change that field alone, stop at its ends and keep the focus, and the chat box behind has its own undo after. And while a
// font opens, no Escape closes the Open window and no key reaches the page, wherever the focus is (#1219).

const playwright = require('playwright');

const args = process.argv.slice(2);
const url = args.find((a) => /^https?:/.test(a)) ?? 'http://localhost:5173/';
const cmd = process.platform === 'darwin' ? 'Meta' : 'Control';
const KEPT = ['Backspace', `${cmd}+z`, `${cmd}+ArrowLeft`];
const KEYS = { select: ['Delete', ...KEPT, 'ArrowUp', 'j', 'h', `${cmd}+a`, `${cmd}+2`, 'Enter', 'Escape'], pen: [`${cmd}+z`, `${cmd}+2`, 'Enter', 'Escape'] };
/** Each dialog, and a line of its text to click. */
const DIALOGS = { 'the shortcuts': ['dialog:has(dl)', 'h2, h3'], '⌘K': ['#cmdk', '.cmdk-foot'], 'Report a problem': ['#report-dialog', 'h2'], 'Save as': ['[data-act="copy-dialog"]', 'h2'], 'Open': ['[data-act="open-dialog"]', 'h2'], 'Export': ['[data-act="export-dialog"]', 'h2'], 'a project that is here already': ['[data-act="place-dialog"]', 'h2'] };

(async () => {
  const browser = await playwright[args.includes('--webkit') ? 'webkit' : 'chromium'].launch();
  let failed = false;
  const check = (ok, msg) => { console.log(ok ? 'ok' : 'FAIL', msg); if (!ok) failed = true; };
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  page.on('pageerror', (e) => check(false, e.message));
  // Marks a press as held on from an earlier one, before the app hears it.
  await page.addInitScript(() => window.addEventListener('keydown', (e) => { if (window.holding) Object.defineProperty(e, 'repeat', { value: true }); }, { capture: true }));
  await page.goto(url);
  await page.waitForFunction(() => window.stemma?.session);
  await page.evaluate(() => {
    const s = stemma.session;
    s.tools.edit([{ op: 'setWidth', glyph: 'n', args: { width: 640 } }], { why: 'a step to undo' });
    s.canvas.setSelection(s.font.glyphs.n.layers[s.state.master].paths[0].points.slice(0, 3).map((p) => p.id));
    window.addEventListener('keydown', (e) => { window.lastKey = e; }, { capture: true });
    window.presses = 0;
    document.querySelector('#cmdk-open').addEventListener('click', () => { window.presses++; });
  });
  /** What a key could change, once the canvas has drawn it. */
  const state = () => page.evaluate(async () => {
    await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
    const s = stemma.session;
    return JSON.stringify([s.font.glyphs.n, [...s.state.selection], s.state.master, !!s.state.cutMode, document.querySelector('#scene-area').dataset.tool, document.querySelector('.stage .pen-draft')?.outerHTML]);
  });
  const show = (dialog) => page.evaluate((q) => /** @type {HTMLDialogElement} */ (document.querySelector(q)).showModal(), dialog);
  const close = () => page.evaluate(() => { document.querySelector('[data-smoke]')?.remove(); /** @type {HTMLDialogElement | null} */ (document.querySelector('dialog:modal'))?.close(); });
  /** Put the focus on a button added to the dialog, on the dialog by a click on its text, or on the page. */
  const focus = async (at, [dialog, text]) => {
    if (at === 'its text') await page.locator(dialog).locator(text).first().click();
    else await page.evaluate(([where, q]) => {
      if (where === 'the page') { /** @type {HTMLElement} */ (document.activeElement).blur(); return; }
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: 'x' });
      b.dataset.smoke = '';
      document.querySelector(q).append(b);
      b.focus();
    }, [at, dialog]);
    return page.evaluate(() => document.activeElement?.tagName);
  };
  const wants = { 'a button': 'BUTTON', 'its text': 'DIALOG', 'the page': 'BODY' };

  for (const pass of ['select', 'pen']) {
    if (pass === 'pen') {
      await page.keyboard.press('p');
      const r = await page.locator('.stage').first().boundingBox();
      for (const [x, y] of [[-150, -90], [-60, -120], [20, -80]]) await page.mouse.click(r.x + r.width / 2 + x, r.y + r.height / 2 + y);
    }
    const what = pass === 'pen' ? 'a Pen path begun' : 'points selected', before = await state();
    if (pass === 'pen') check(await page.locator('.stage .pen-draft').count() === 1, 'the Pen has a path begun');
    for (const [name, dialog] of Object.entries(DIALOGS)) {
      const wrong = [];
      for (const at of Object.keys(wants)) for (const key of KEYS[pass]) {
        await show(dialog[0]);
        const on = await focus(at, dialog);
        if (on !== wants[at]) wrong.push(`the focus is on ${on}, not on ${at}`);
        await page.keyboard.press(key);
        const kept = await page.evaluate(() => window.lastKey.defaultPrevented);
        await close();
        if (KEPT.includes(key) && !kept) wrong.push(`${key} on ${at} is left to the browser`);
        if (await state() !== before) { wrong.push(`${key} on ${at} changed the canvas`); break; }
      }
      check(!wrong.length, `${name}, ${what}: no key reaches the canvas${wrong.length ? `, but ${wrong.join('; ')}` : ''}`);
      if (wrong.length) { await browser.close(); process.exit(1); }
    }
    // Escape held: the first press closes the sheet, the rest come to the page.
    await show(DIALOGS['the shortcuts'][0]);
    for (let i = 0; i < 3; i++) await page.keyboard.down('Escape');
    await page.keyboard.up('Escape');
    await close();
    check(await state() === before, `Escape held on from the sheet goes no further (${what})`);
    // Enter held on from ⌘K, with the button that opened it focused by its click: it presses the button no more, and does nothing to the drawing.
    await page.locator('#cmdk-open').click();
    await page.keyboard.down('Escape');
    await page.keyboard.up('Escape');
    const presses = await page.evaluate(() => { window.holding = true; return window.presses; });
    for (let i = 0; i < 3; i++) await page.keyboard.press('Enter');
    check(await page.evaluate(() => { window.holding = false; return window.presses; }) === presses && await state() === before, `Enter held on from ⌘K presses nothing and goes no further (${what})`);
    if (pass === 'select') {
      await page.keyboard.down('j'); await page.keyboard.down('j'); await page.keyboard.up('j');
      check(await page.evaluate(() => stemma.session.state.cutMode), 'J held turns treatment editing on once');
      await page.keyboard.press('j');
    }
    await page.evaluate(() => /** @type {HTMLElement} */ (document.activeElement).blur());
    await page.keyboard.press(pass === 'pen' ? 'Enter' : 'ArrowUp');
    check(await state() !== before, `with no dialog the keys work (${what})`);
    if (pass === 'select') {
      await page.keyboard.press(`${cmd}+z`);
      check(await state() === before, 'and undo takes the nudge back');
    }
  }
  const chat = page.getByLabel('Message the agent'), filter = page.locator('#glyph-filter');
  const [undo, redo] = [`${cmd}+z`, `${cmd}+Shift+z`];
  const values = () => Promise.all([chat, filter].map((f) => f.inputValue()));
  /** Undo and redo in the text fields of a dialog, which the app does itself (src/ui/dialogUndo.js): the field's text, the focus and the fields behind are read after every key. */
  async function undoInDialogs() {
    const CMDK = page.locator('#cmdk-input'), TITLE = page.locator('#report-dialog [name="title"]'), DETAILS = page.locator('#report-dialog [name="details"]');
    /** Do keys in a field, and say where the focus or a field behind the dialogs is not as it should be. */
    const press = async (field, keys, wrong) => {
      for (const key of keys) {
        await page.keyboard.press(key);
        const behind = (await values()).join(), on = await field.evaluate((el) => el === document.activeElement);
        if (behind !== 'hello,n' || !on) wrong.push(`${key}: "${behind}" behind${on ? '' : ', the focus gone'}`);
      }
      return field.inputValue();
    };
    /** The texts on the way to the end of the undo, or of the redo, and two presses more. */
    const toEnd = async (field, key, wrong) => {
      const texts = [await field.inputValue()];
      for (let same = 0; same < 3;) {
        const now = await press(field, [key], wrong);
        if (now === texts.at(-1)) same++; else { same = 0; texts.push(now); }
      }
      return texts;
    };
    const say = (wrong) => (wrong.length ? `, but ${wrong.slice(0, 3).join('; ')}` : '');
    /** Close the dialogs and see that the chat box has its own undo and redo. */
    const after = async (what) => {
      while (await page.evaluate(() => !!document.querySelector('dialog:modal'))) await close();
      await chat.click();
      let left = 'hello';
      // What was typed in the dialog is in the browser's history still, unseen, so it takes a press for each of those first.
      for (let n = 0; n < 150 && left === 'hello'; n++) { await page.keyboard.press(undo); left = await chat.inputValue(); }
      if (left === 'hello' || !'hello'.startsWith(left)) check(false, `${what}: undo works in the chat box after it: "${left}"`);
      await chat.click(); // in WebKit the focus can be on the page now
      for (let n = 0; n < 150 && await chat.inputValue() !== 'hello'; n++) await page.keyboard.press(redo);
      for (let n = 0; n < 3; n++) await page.keyboard.press(redo);
      check((await values()).join() === 'hello,n', `${what}: the chat box has its own undo and redo after it: "${(await values()).join()}"`);
    };
    const begin = async () => {
      await page.reload();
      await page.waitForFunction(() => window.stemma?.session);
      for (const [f, text] of [[filter, 'n'], [chat, 'hello']]) { await f.click(); await page.keyboard.type(text); }
    };

    // Random typing, deleting and moving from a seed, against a plain model of the text.
    for (const [name, dialog, field, seed] of [['⌘K', '#cmdk', CMDK, 1], ['Report a problem', '#report-dialog', DETAILS, 2], ['Report a problem', '#report-dialog', DETAILS, 3]]) {
      await begin();
      await show(dialog);
      await field.click();
      let state = seed, text = '', caret = 0;
      const random = (n) => { state = (state * 48271) % 2147483647; return state % n; }, wrong = [], seen = [''];
      for (let i = 0; i < 90; i++) {
        const what = random(10);
        if (what < 5) {
          const c = 'ab c'[random(4)];
          await page.keyboard.press(c === ' ' ? 'Space' : c);
          text = text.slice(0, caret) + c + text.slice(caret++);
        } else if (what < 7) {
          await page.keyboard.press('Backspace');
          if (caret) text = text.slice(0, --caret) + text.slice(caret + 1);
        } else if (what < 8) { await page.keyboard.press('ArrowLeft'); caret = Math.max(0, caret - 1); }
        else {
          const key = what === 8 ? undo : redo;
          text = await press(field, Array(1 + random(3)).fill(key), wrong);
          caret = await field.evaluate((el) => el.selectionStart);
          if (!seen.includes(text)) wrong.push(`${key} wrote "${text}", which was never there`);
        }
        const now = await field.inputValue();
        if (now !== text) { wrong.push(`"${now}" and not "${text}" at ${i}`); break; }
        seen.push(text);
      }
      const back = await toEnd(field, undo, wrong), again = await toEnd(field, redo, wrong);
      if (back.at(-1) !== '' || back.some((s) => !seen.includes(s))) wrong.push(`undo went ${JSON.stringify(back)}`);
      if (again.at(-1) !== text && !again.includes(text)) wrong.push(`redo did not bring "${text}" back: ${JSON.stringify(again)}`);
      check(back.length > 5 && !wrong.length, `typing, deleting, undo and redo at random in ${name} (seed ${seed}) are as they should be${say(wrong)}`);
      await after(`${name}, seed ${seed}`);
    }

    // A dialog over another, one opened again, and a text the app writes into an open one.
    await begin();
    let wrong = [];
    await show('#report-dialog');
    await TITLE.fill('');
    await TITLE.click();
    await page.keyboard.type('T');
    await DETAILS.click();
    await page.keyboard.type('one two');
    await page.keyboard.press(`${cmd}+k`);
    await CMDK.click();
    const list = page.locator('#cmdk-list'), empty = await list.innerText();
    await page.keyboard.type('nn');
    if (await list.innerText() === empty) wrong.push('the list of ⌘K did not follow the typing');
    if ((await toEnd(CMDK, undo, wrong)).at(-1) !== '') wrong.push('⌘K has text left');
    if (await list.innerText() !== empty) wrong.push('the list of ⌘K did not follow the undo');
    await page.evaluate(() => /** @type {HTMLDialogElement} */ (document.querySelector('#cmdk')).close());
    await DETAILS.click();
    const report = await toEnd(DETAILS, undo, wrong);
    if (report.join('|') !== 'one two|one |') wrong.push(`the report went ${JSON.stringify(report)}`);
    if (await TITLE.inputValue() !== 'T') wrong.push('undo in one field changed another');
    check(!wrong.length, `⌘K over a report: each keeps its own undo, and the list follows${say(wrong)}`);
    wrong = [];
    await page.keyboard.type('zebra');
    const preview = page.locator('#report-dialog [data-preview]');
    // It is drawn a moment after the field changed.
    const shows = async (has) => { for (let n = 0; n < 30; n++) { if ((await preview.textContent())?.includes('zebra') === has) return true; await page.waitForTimeout(100); } return false; };
    if (!await shows(true)) wrong.push('the preview did not follow the typing');
    await press(DETAILS, [undo], wrong);
    if (!await shows(false)) wrong.push('the preview did not follow the undo');
    await page.keyboard.type('zebra');
    await DETAILS.evaluate((el) => { el.value = 'a draft'; });
    if (await press(DETAILS, [undo, undo], wrong) !== 'a draft') wrong.push('undo wrote over a draft');
    await DETAILS.evaluate((el) => el.setSelectionRange(7, 7));
    await page.keyboard.type('!');
    if ((await toEnd(DETAILS, undo, wrong)).join('|') !== 'a draft!|a draft') wrong.push(`undo after a draft gave "${await DETAILS.inputValue()}"`);
    await DETAILS.evaluate((el) => { el.value = 'another'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    if (await press(DETAILS, [undo], wrong) !== 'another') wrong.push('undo wrote over a draft that a script told the page of');
    // A key that changes nothing, a draft and then a character: the key and not the character is what saw the draft.
    await DETAILS.fill('');
    await page.keyboard.press('Backspace');
    await DETAILS.evaluate((el) => { el.value = 'a third'; el.setSelectionRange(7, 7); });
    await page.keyboard.type('!');
    if (await press(DETAILS, [undo, undo], wrong) !== 'a third') wrong.push('undo wrote over a draft after a key that changed nothing');
    await DETAILS.evaluate((el) => { el.value = 'another'; });
    await DETAILS.evaluate((el) => el.setSelectionRange(2, 5));
    await page.keyboard.type('X');
    await press(DETAILS, [undo], wrong);
    const picked = await DETAILS.evaluate((el) => [el.value, el.selectionStart, el.selectionEnd].join());
    if (picked !== 'another,2,5') wrong.push(`undo of typing over a selection gave ${picked}`);
    await DETAILS.evaluate((el) => el.setSelectionRange(7, 7));
    await page.keyboard.type('?');
    await close();
    await show('#report-dialog');
    await DETAILS.click();
    const left = await DETAILS.inputValue();
    if (await press(DETAILS, [undo, undo], wrong) !== left) wrong.push('a dialog opened again undid what was typed before');
    check(!wrong.length, `a draft the app writes, the preview, and a report opened again${say(wrong)}`);
    await after('two dialogs and a draft');

    // Text dragged inside one field and to another. The browser starts a drag only once the button was held for a while.
    await begin();
    wrong = [];
    await show('#report-dialog');
    await DETAILS.fill('');
    await TITLE.fill('');
    await TITLE.click();
    await page.keyboard.type('one two');
    const drag = async (to, x) => {
      await TITLE.evaluate((el) => el.setSelectionRange(0, 4));
      const [a, b] = [await TITLE.boundingBox(), await to.boundingBox()];
      await page.mouse.move(a.x + 14, a.y + a.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(600);
      await page.mouse.move(b.x + x / 2, b.y + 12, { steps: 4 });
      await page.mouse.move(b.x + x, b.y + 12, { steps: 4 });
      await page.mouse.up();
    };
    await drag(TITLE, 200);
    if (await TITLE.inputValue() !== 'twoone ') wrong.push(`the drag gave "${await TITLE.inputValue()}"`);
    await TITLE.focus();
    const inside = await toEnd(TITLE, undo, wrong);
    if (!['twoone |one two|one |', 'twoone |two|one two|one |'].includes(inside.join('|'))) wrong.push(`undo went ${JSON.stringify(inside)}`);
    const forth = await toEnd(TITLE, redo, wrong);
    if (forth.at(-1) !== 'twoone ') wrong.push(`redo went ${JSON.stringify(forth)}`);
    for (let n = 0; n < 9 && await TITLE.inputValue() !== 'one two'; n++) await page.keyboard.press(undo);
    await drag(DETAILS, 60);
    if (await TITLE.inputValue() !== 'two' || await DETAILS.inputValue() !== 'one ') wrong.push(`the drag to another field gave "${await TITLE.inputValue()}" and "${await DETAILS.inputValue()}"`);
    await DETAILS.focus();
    if (await press(DETAILS, [undo, undo], wrong) !== '' || await TITLE.inputValue() !== 'two') wrong.push('undo where it was dropped did not take back that half alone');
    await TITLE.focus();
    if (await press(TITLE, [undo], wrong) !== 'one two') wrong.push(`undo where it came from gave "${await TITLE.inputValue()}"`);
    check(!wrong.length, `text dragged in a field and to another goes back${say(wrong)}`);
    await after('text dragged');

    // The Edit menu's undo and redo stay the browser's, and its redo can write a text twice: one undo of the app takes that back.
    await begin();
    wrong = [];
    await show('#report-dialog');
    await DETAILS.fill('');
    await DETAILS.click();
    await page.keyboard.type('abc');
    await page.keyboard.type(' d');
    await press(DETAILS, [undo], wrong);
    await page.evaluate(() => document.execCommand('undo'));
    const between = await DETAILS.inputValue();
    await page.evaluate(() => document.execCommand('redo'));
    const doubled = await DETAILS.inputValue();
    await DETAILS.focus();
    await page.keyboard.press(undo);
    check(!wrong.length && await DETAILS.inputValue() === between, `the browser's own redo ("${doubled}") goes back with one undo: "${await DETAILS.inputValue()}", "${between}" before it${say(wrong)}`);
  }
  for (const [name, dialog, inside] of [['⌘K', '#cmdk', '#cmdk-input'], ['Report a problem', '#report-dialog', '[name="details"]']]) {
    await page.reload(); // no history yet
    await page.waitForFunction(() => window.stemma?.session);
    for (const [f, text] of [[filter, 'n'], [chat, 'hello']]) { await f.click(); await page.keyboard.type(text); }
    for (const time of ['first', 'second']) {
      await show(dialog);
      const field = page.locator(dialog).locator(inside), was = await field.inputValue(), wrong = [];
      await field.click();
      for (const key of [undo, undo, redo, undo]) {
        await page.keyboard.press(key);
        const now = await values(), on = await field.evaluate((el) => el === document.activeElement);
        if (now.join() !== 'hello,n' || !on || await field.inputValue() !== was) wrong.push(`${key}: ${now.join()}${on ? '' : ', the focus gone'}`);
      }
      check(!wrong.length, `undo and redo in ${name}, open the ${time} time and not typed in, change no field${wrong.length ? `, but ${wrong.join('; ')}` : ''}`);
      await close();
    }
    await chat.click();
    await page.keyboard.press(redo);
    check(await chat.inputValue() === 'hello', `then a redo in the chat box writes nothing twice (${name})`);
    await page.keyboard.press(undo);
    check((await chat.inputValue()).length < 5, `undo works there (${name})`);
    for (let i = 0; i < 6; i++) await page.keyboard.press(redo);
    check(await chat.inputValue() === 'hello', `and redo brings the message back (${name}): "${await chat.inputValue()}"`);
  }
  await undoInDialogs();
  /** A font file whose open waits until it is let go. */
  const heldOpen = async () => {
    await page.reload();
    await page.waitForFunction(() => window.stemma?.session);
    await page.evaluate(() => { stemma.files.files.openZip = () => new Promise((ok) => { window.land = () => ok({ opened: 'Other', notes: [], problems: [] }); }); document.querySelector('[data-act="open-dialog"]').addEventListener('close', () => { window.timesShut = (window.timesShut ?? 0) + 1; }); });
    const shown = () => page.evaluate(() => [...document.querySelectorAll('dialog:modal')].map((d) => d.dataset.act ?? d.id).join());
    for (const at of Object.keys(wants)) {
      await page.locator('[data-menu="app"] > summary').click();
      await page.locator('[data-act="show-open"]').click();
      const chosen = page.waitForEvent('filechooser');
      await page.locator('[data-act="open-zip"]').click();
      await (await chosen).setFiles({ name: 'Other.stemma.zip', mimeType: 'application/zip', buffer: Buffer.from(`504b0506${'00'.repeat(18)}`, 'hex') }); // a zip with nothing in it: the page looks into a zip before it opens it
      await page.waitForFunction(() => window.land);
      const on = await focus(at, DIALOGS.Open), after = [];
      for (const key of [`${cmd}+k`, 'Escape', 'Escape', 'Escape', 'Escape', `${cmd}+k`]) { await page.keyboard.press(key); await page.waitForTimeout(60); after.push(await shown()); }
      const closed = await page.evaluate(() => window.timesShut ?? 0);
      check(on === wants[at] && after.every((d) => d === 'open-dialog') && !closed, `while a font opens the Open window stays, with the focus on ${at} (${on}): ${[...new Set(after)].join(' | ')}, closed ${closed} times`);
      await page.evaluate(() => { document.querySelector('[data-smoke]')?.remove(); window.land(); delete window.land; });
      await page.waitForFunction(() => window.timesShut);
      await page.evaluate(() => { delete window.timesShut; });
      check(await shown() === '', `and closes when it has landed: "${await shown()}"`);
    }
  };
  await heldOpen();
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
