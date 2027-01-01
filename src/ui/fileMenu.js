// File controls in the top bar: one menu under the Stemma icon (Kim's pick in
// the round 3 screens exploration) holding Save, Open… and Export…, a window
// for each of the last two (Kim, 28 December 2026, #1219), and the save state
// beside it. Everything here calls
// the files service (src/store/files.js), the same one the CLI and the agent
// use, so a header Save and a typed "save" share their history.
//
//   Save            to this browser (OPFS); also syncs the linked folder. Cmd-S.
//   Save as a copy  the open font as a new project under another family name (#88); the copy stays open.
//   Open…           a window: projects saved in this browser (one that does not open can then be downloaded as it is, #1093; a file of one that has other work here asks first: keep both, replace or cancel, #1349), a folder (also a .glyphspackage), a .stemma.zip, a Glyphs file
//                   (.glyphs, Glyphs 2 or 3, or a zipped .glyphspackage), a compiled .otf font
//                   Also there: delete a saved project (to the trash, or permanently with Shift), and Free storage:
//                   empty the trash and unfinished copies; both work while a failed copy still fails
//   Link a folder   (Chromium) keep the font's files in a folder on disk too, written at each save
//   Export…         a window: .stemma.zip, UFO zip, .glyphs, .glyphspackage, .otf, .ttf, variable .ttf and .otf, SVG images; a check box packs a font for a website (.woff2); a click here is the person's own act, so it downloads now
//   Theme           System, Light or Dark (src/ui/theme.js): a view setting of this browser, never an undo step
//
// The markup hangs off data-act hooks, so the header can be restyled or moved
// without changing the behaviour here.

import { browserCollections } from './browserCollections.js';
import { sectionNamed } from './imageSections.js';
import { sectionFile } from './sectionImage.js';
import { createStoreClient, readDirectoryHandle, readFileList } from '../store/client.js';
import { createFileService } from '../store/files.js';
import { openedMessage, placeQuestion, projectLabels } from '../store/openingReport.js';
import { broughtInSaid, takenOutSaid } from './allProjects.js';
import { escapeHtml } from '../core/html.js';
import { masterById, masterOfTarget } from '../core/model.js';
import { quoteWord } from '../core/words.js';
import { glyphDrawings, glyphImagesFile } from '../store/glyphImages.js';
import { keyText } from './keyLabels.js';
import { THEMES, THEME_LABELS } from './theme.js';
import './controls.js'; // <ui-menu-button>, around the app menu

/** @param {import('./theme.js').Theme} t */
const themeTitle = (t) => (t === 'system' ? 'Follow the light or dark setting of your computer' : `Always ${THEME_LABELS[t].toLowerCase()}, whatever your computer is set to`);

/**
 * extraItems: [{ label, act, run }] added at the foot of the menu (the Problems commands); run is called on click.
 * attachments: files the chat holds for the project (createFileService's attachments; the chat's images).
 * peekTab(name): shows the right pane's tab of that name, where there is one, and answers how to go back (layout.js).
 * theme: the page's theme (src/ui/theme.js mountTheme); with none the menu has no Theme rows.
 * @param {{ session: any, el: HTMLElement, storageScope?: string | null, onStatus?: (message: string) => void, tell?: (message: string) => void, onOpened?: (font: any) => void, onFailed?: (failure: { action: 'open' | 'save' | 'save as' | 'link' | 'export', file: string, error: any }) => void, extraItems?: Array<{ label: string, act: string, run: () => unknown }>, attachments?: any, peekTab?: (name: string) => () => void, theme?: { get: () => import('./theme.js').Theme, set: (theme: import('./theme.js').Theme) => void, forced?: () => boolean } | null }} options
 */
export function mountFileControls({ session, el, storageScope = null, onStatus = () => {}, onOpened = () => {}, onFailed = () => {}, extraItems = [], attachments = null, theme = null, tell = () => {}, peekTab = () => () => {} }) {
  const ac = new AbortController(); // P7: dispose() takes every listener and subscription with it
  const { signal } = ac;
  const store = createStoreClient({ scope: storageScope });
  /** The File System Access folder picker, where the browser has one (Chromium). */
  const picker = /** @type {Window & { showDirectoryPicker?: (options: { id: string, mode: string }) => Promise<FileSystemDirectoryHandle> }} */ (window);
  const canLink = typeof picker.showDirectoryPicker === 'function';
  const { collectionContext } = browserCollections(storageScope);
  const files = createFileService({ store, session, download, attachments, collectionContext, tell });
  // Every menu item that has a CLI spelling goes through the one file method the CLI and the agent use
  // (session.tools.project, rubric S4), as the person. The file pickers (open a folder, a zip or a
  // .glyphs file, link a folder) carry bytes only a click can give, so they call the service.
  /** @param {any} req */
  const project = (req) => session.tools.project(req, { by: 'person' });
  /** What a failed open reads, for the Problems entry. @param {string | (() => string)} file */
  const opening = (file) => ({ action: /** @type {const} */ ('open'), file });
  /** What a failed export was to write, for the same. @param {string} file */
  const exportOf = (file) => ({ action: /** @type {const} */ ('export'), file });
  /** The font a save writes, by the name the person knows it by. */
  const fontName = () => session.font?.familyName || files.projectId || 'The font';

  el.innerHTML = `
    <ui-menu-button><details class="menu app-menu" data-menu="app">
      <summary class="brand" title="${keyText('File: save, open and export (Cmd-S saves)')}"><img src="src/ui/stemma.svg" alt="Stemma"></summary>
      <div class="menu-items" role="menu">
        <button type="button" role="menuitem" data-act="save" title="Save to this browser; also writes to the linked folder">Save <kbd>${keyText('⌘S')}</kbd></button>
        <button type="button" role="menuitem" data-act="save-as" title="Save the open font as a new project with its own family name and folder; the copy stays open and the original is unchanged">Save as a copy…</button>
        ${canLink ? '<button type="button" role="menuitem" data-act="link" title="Keep a copy of the project in a folder on disk; every save updates it">Link a folder for saving…</button>' : ''}
        <hr>
        <button type="button" role="menuitem" data-act="show-open" title="Open a font saved in this browser or a file on this computer; delete saved fonts">Open…</button>
        <button type="button" role="menuitem" data-act="show-export" title="Export the font as a project, font files or images">Export…</button>
        ${theme ? `<hr>
        <div class="menu-label muted small" id="theme-label">Theme</div>
        <div data-act="theme" class="menu-group" role="group" aria-labelledby="theme-label">${THEMES.map((t) => `<label class="menu-check" data-title="${themeTitle(t)}" title="${themeTitle(t)}"><input type="radio" name="stemma-theme" role="menuitemradio" value="${t}"> ${THEME_LABELS[t]}</label>`).join('')}</div>` : ''}
        ${extraItems.length ? `<hr>${extraItems.map((it) => `<button type="button" role="menuitem" data-extra="${escapeHtml(it.act)}">${escapeHtml(it.label)}</button>`).join('')}` : ''}
      </div>
    </details></ui-menu-button>
    <dialog class="report-dialog name-dialog" data-act="copy-dialog" aria-labelledby="copy-title">
      <form data-act="copy-form">
        <header><h2 id="copy-title">Save as a copy</h2></header>
        <div class="report-fields">
          <label>Family name of the copy <input name="family" autocomplete="off" required pattern=".*\\S.*" autofocus></label>
          <p id="copy-name-error" role="alert" hidden></p>
          <p class="muted small">The copy stays open. The original is unchanged.</p>
        </div>
        <footer><button type="button" data-act="copy-cancel">Cancel</button><button type="submit" class="primary">Save copy</button></footer>
      </form>
    </dialog>
    <dialog class="report-dialog file-dialog" data-act="open-dialog" aria-labelledby="open-title">
      <form data-act="open-form">
        <header><h2 id="open-title">Open</h2></header>
        <div class="file-choices">
          <h3 id="open-saved">Saved in this browser</h3>
          <div data-act="projects" role="group" aria-labelledby="open-saved"></div>
          <div data-act="all-projects" hidden>
            <div class="pane-row"><button type="button" class="row-pick" data-act="download-all" aria-describedby="all-leaves-out">Download all projects</button></div>
            <p class="muted small" id="all-leaves-out">One file with every project as last saved. Open .stemma.zip… brings them back, in this browser or another. Reference collections, links to folders, the trash, unfinished copies and your settings are not in it.</p>
          </div>
          <ul class="small" data-act="all-said" aria-label="What happened to each project" hidden></ul>
          <h3 id="open-files">Files on this computer</h3>
          <div role="group" aria-labelledby="open-files">
            <div class="pane-row"><button type="button" class="row-pick" data-act="open-folder" title="Open a .stemma folder, a designspace folder, UFOs or a .glyphspackage folder">Open folder…</button></div>
            <div class="pane-row"><button type="button" class="row-pick" data-act="open-zip" title="Open a .stemma.zip, or bring back the file of Download all projects">Open .stemma.zip…</button></div>
            <div class="pane-row"><button type="button" class="row-pick" data-act="open-glyphs" title="Import a .glyphs file (format 2 or 3), or a zipped .glyphspackage, as a new project">Import .glyphs file…</button></div>
            <div class="pane-row"><button type="button" class="row-pick" data-act="open-font" title="Open a compiled .otf font as a new project: outlines, glyph names, code points and metrics; kerning, features and hints are not read yet">Open a font file (.otf)…</button></div>
          </div>
        </div>
        <footer><p class="muted small" data-act="open-said" role="status"></p><button type="button" data-act="free-storage" title="Empty the trash and remove unfinished copies of opened files that no tab is still writing">Free storage</button><button type="button" data-act="open-close">Close</button></footer>
      </form>
    </dialog>
    <dialog class="report-dialog name-dialog" data-act="place-dialog" aria-labelledby="place-title" aria-describedby="place-said">
      <form data-act="place-form">
        <header><h2 id="place-title">This project is here already</h2></header>
        <div class="report-fields" id="place-said" data-act="place-said"></div>
        <footer><button type="button" class="primary" data-act="place-both">Keep both</button><button type="button" data-act="place-replace">Replace</button><button type="button" data-act="place-cancel">Cancel</button></footer>
      </form>
    </dialog>
    <dialog class="report-dialog file-dialog" data-act="export-dialog" aria-labelledby="export-title">
      <form data-act="export-form">
        <header><h2 id="export-title">Export</h2></header>
        <div class="file-choices" data-act="formats" role="radiogroup" aria-labelledby="export-title"></div>
        <footer><label class="file-choice" title="Packs the fonts as WOFF2, the smallest of the formats browsers load. For the four font formats"><input type="checkbox" data-act="export-web"><span>For a website (.woff2)</span></label><button type="button" data-act="export-cancel">Cancel</button><button type="submit" class="primary">Export</button></footer>
      </form>
    </dialog>
    <span class="save-state muted small" data-act="save-state" aria-live="polite"><span data-save-label></span></span>
    <input type="file" data-act="zip-input" accept=".zip,application/zip" hidden>
    <input type="file" data-act="glyphs-input" accept=".glyphs,.zip" hidden>
    <input type="file" data-act="font-input" accept=".otf,font/otf" hidden>
    <input type="file" data-act="dir-input" webkitdirectory multiple hidden>`;
  /**
   * A control in the menu by its data-act: a button, an input, a form or a list.
   * @param {string} act
   * @returns {any}
   */
  const q = (act) => el.querySelector(`[data-act="${act}"]`);
  const closeMenus = () => { for (const d of /** @type {NodeListOf<HTMLDetailsElement>} */ (el.querySelectorAll('details.menu'))) d.open = false; };
  const openDialog = q('open-dialog'), exportDialog = q('export-dialog'), placeDialog = q('place-dialog');
  /** The status line, and the Open window's own line while it is open: the page behind a dialog is dimmed. @param {string} msg */
  const status = (msg) => { onStatus(msg); if (openDialog.open) q('open-said').textContent = msg; };

  function download(bytes, fileName) {
    const url = URL.createObjectURL(new Blob([bytes], { type: fileName.endsWith('.zip') ? 'application/zip' : fileName.endsWith('.json') ? 'application/json' : fileName.endsWith('.svg') ? 'image/svg+xml' : 'application/octet-stream' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: fileName });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  /** The section that words name, for a picture that is asked for and waits for the person's click. Refuses what no picture can be made of. @param {string | undefined} name @param {{ svg?: boolean }} [as] */
  session.pictureAsked = (name, as) => { const { id, label, note } = sectionNamed(name, as); return { section: id, label, ...(note ? { note } : {}) }; };
  /** A picture of a section of the app, to the person's disk (issue #1091): `export image chat`. show: a tab of the right pane that is not in view is shown while the picture is taken, since the button that was clicked is in another. @param {string | undefined} name @param {{ svg?: boolean, show?: boolean }} [as] */
  session.sectionPicture = async (name, { svg = false, show = false } = {}) => {
    const section = sectionNamed(name, { svg }), back = show ? peekTab(section.id) : () => {};
    const file = await sectionFile(section, { svg }).finally(back);
    download(file.bytes, file.fileName);
    const { bytes, fileName, ...said } = file;
    return { exported: fileName, ...said };
  };

  /** The images of glyphs the Export window offers after the formats: each one's label, what it holds, and whether it is every glyph. */
  const IMAGES = Object.freeze({
    'svg-one': { label: 'SVG of the glyph in view', summary: 'the glyph in view as an image, in the layer in view, live treatments and components drawn in', every: false },
    'svg-all': { label: 'SVG of every glyph (zip)', summary: 'one image per glyph, as the Grid shows them: the glyph in view in the layer in view, the others in its master', every: true },
  });
  /** What was exported last on this page, which the window opens on. */
  let format = 'otf';
  const chosen = () => /** @type {HTMLInputElement | null} */ (exportDialog.querySelector('[name="stemma-format"]:checked'))?.value ?? format;
  /** Only a font can be packed for a website. The check stays as it was for when one is chosen again. */
  const showWeb = () => { const f = files.formats[chosen()]; q('export-web').disabled = !(f?.fonts || f?.variable); };

  function fillFormats() {
    const on = chosen();
    q('formats').innerHTML = Object.entries({ ...files.formats, ...IMAGES }).map(([k, f]) => `<label class="file-choice"><input type="radio" name="stemma-format" value="${k}"${k === on ? ' checked' : ''}><span>${escapeHtml(f.label)} <small class="muted">${escapeHtml(f.summary)}</small></span></label>`).join('');
    showWeb();
  }

  /** Export what the window has chosen: the person's own click, so it downloads now. @param {string} key @param {boolean} woff2 */
  function exportAs(key, woff2) {
    if (Object.hasOwn(IMAGES, key)) {
      const { label, every } = IMAGES[/** @type {keyof typeof IMAGES} */ (key)];
      return exportImages(every).catch((error) => { status(`The images were not exported: ${error.message}`); onFailed({ ...exportOf(label.replace(' (zip)', '')), error }); });
    }
    return run(() => noted(project({ action: 'export', format: key, direct: true, ...(woff2 ? { woff2 } : {}) }), (r) => `# exported ${/** @type {any} */ (r).exported} from the File menu (not replayed)`), (r) => `Exported ${r.exported}${[...r.notes, ...(r.format === 'zip' ? r.written ?? [] : [])].map((n) => ` · ${n}`).join('')}`, exportOf(woff2 ? files.formats[key].label.replace(/\(\.[ot]tf\)/, '(.woff2)') : files.formats[key].label));
  }

  /**
   * Hand over glyphs as SVG images (src/store/glyphImages.js): the glyph in view in the layer in view, or every glyph
   * as the Grid shows them (glyphDrawings: the glyph in view in the layer in view, the others in its master; a glyph
   * with no drawing there is left out), each drawn as the canvas draws it. A view of the font, as Glyphs' image export
   * is: nothing is saved and nothing is replayed.
   * @param {boolean} every
   */
  async function exportImages(every) {
    const s = session.state, font = session.font;
    const m = masterById(font, masterOfTarget(s.master));
    // Drawing every glyph takes a moment: say so, and let the status bar paint before the work starts.
    if (every) { status('Exporting…'); await new Promise((done) => requestAnimationFrame(() => setTimeout(done))); }
    const drawings = glyphDrawings(font, every ? Object.keys(font.glyphs) : [s.glyph], { target: s.master, glyph: s.glyph, live: session.live });
    const file = await glyphImagesFile(drawings, { metrics: m.metrics, zipName: `${font.familyName ?? 'Font'} ${m.name} SVG.zip` });
    if (!file) { status('No drawing to export in this master.'); return; }
    download(file.bytes, file.fileName);
    session.noteLine(`# exported ${file.fileName} as SVG images from the File menu (not replayed)`);
    const notes = drawings.flatMap((d) => (d.note ? [`${d.note}.`] : []));
    status([`Exported ${file.count === 1 ? file.fileName : `${file.count} glyphs as SVG in ${file.fileName}`}${notes.length ? '.' : ''}`, ...notes].join(' '));
  }

  /** Saved projects that did not open in this session: each has a row under its own, in the Open window, that downloads its files as they are. @type {Set<string>} */
  const refused = new Set();

  /** Open a saved project. One that does not open can still be got out of this browser. @param {string} id @param {string} name */
  async function openSaved(id, name) {
    try { const r = await project({ action: 'open', project: id, discard: true }); refused.delete(id); return r; } catch (err) {
      refused.add(id);
      refreshProjects();
      // A browser's own error has a message that cannot be set, so this is a new one with all that run and the Problems entry read.
      const { name: kind, side, stage, folder, stack } = err;
      throw Object.assign(new Error(`${String(err.message).replace(/\.$/, '')}. Open… in the Stemma menu now has Download ${name}, which hands over its files as they are`, { cause: err }), { name: kind, stack }, side && { side }, stage && { stage, folder });
    }
  }

  /** Hand over a saved project's files as they are, read by nobody, so also those of one that does not open. @param {string} id */
  async function downloadSaved(id) {
    const { bytes, fileName } = await store.exportZip({ projectId: id });
    download(bytes, fileName);
    session.noteLine(`# downloaded ${fileName} from the File menu (not replayed)`);
    return { fileName };
  }

  /** Show what came of the file of all projects: the sentence in the status line, each project in the list of the Open window, which goes when the window closes. @param {{ said: string, lines: string[] }} what */
  function sayAll({ said, lines }) {
    const list = q('all-said');
    list.innerHTML = lines.map((line) => `<li>${escapeHtml(line)}</li>`).join('');
    list.hidden = !lines.length;
    list.scrollIntoView({ block: 'nearest' });
    return said;
  }

  /** Every project saved here in one file, for the person alone: no command and no tool does it. Changes that are not saved would not be in it. */
  function downloadAll() {
    return run(async () => {
      if (files.dirty()) throw Object.assign(new Error('No file was made. Save the open font first: its last changes are not saved, so they would not be in the file'), { declined: true });
      const r = await store.exportProjects();
      if (r.fileName) {
        download(r.bytes, r.fileName);
        session.noteLine(`# downloaded ${r.fileName} from the File menu (not replayed)`);
      }
      return r;
    }, (r) => sayAll(takenOutSaid(r)), exportOf('all projects (stemma-projects.zip)'));
  }

  async function refreshProjects() {
    try {
      const list = await files.list(), labels = projectLabels(list), label = (/** @type {{ id: string }} */ p) => escapeHtml(labels.get(p.id) ?? p.id);
      // The rows are made again while the window is open, so the focus goes to the row it was on, or the one now in its place.
      const buttons = () => /** @type {HTMLElement[]} */ ([...q('projects').querySelectorAll('button')]);
      const was = document.activeElement, at = buttons().findIndex((b) => b === was), key = JSON.stringify({ .../** @type {HTMLElement | null} */ (was)?.dataset });
      // Every project but the open one can be deleted: a click moves it to the trash, Shift-click deletes it for good.
      q('projects').innerHTML = list.length
        ? list.map((p) => `<div class="pane-row"><button type="button" class="row-pick" data-project="${escapeHtml(p.id)}"${p.current ? ' aria-current="true"' : ''}>${label(p)}${p.current ? ' (open)' : ''}</button>${p.current ? '' : `<button type="button" class="icon-btn" data-delete="${escapeHtml(p.id)}" data-name="${label(p)}" aria-label="Delete ${label(p)}…" title="Move to the trash; Shift-click deletes it for good and frees its room now"><span class="icon icon-x" aria-hidden="true"></span></button>`}</div>${refused.has(p.id) ? `<div class="pane-row row-nested"><button type="button" class="row-pick" data-download="${escapeHtml(p.id)}" title="This project did not open. Its files as they are, in a .stemma.zip">Download ${label(p)}</button></div>` : ''}`).join('')
        : '<p class="muted">None yet</p>';
      q('all-projects').hidden = !list.length;
      if (at >= 0) (buttons().find((b) => JSON.stringify({ ...b.dataset }) === key) ?? buttons()[Math.min(at, buttons().length - 1)] ?? q('open-folder')).focus();
      const savedName = (/** @type {HTMLElement} */ b) => String(b.textContent).replace(/ \(open\)$/, '');
      for (const b of q('projects').querySelectorAll('[data-project]')) b.onclick = () => { if (b.dataset.project !== files.projectId && confirmDiscard()) run(() => noted(openSaved(b.dataset.project, savedName(b)), () => `# open ${b.dataset.project} --discard (drops unsaved changes; not replayed)`), openedMsg, opening(savedName(b))); };
      for (const b of q('projects').querySelectorAll('[data-download]')) b.onclick = () => run(() => downloadSaved(b.dataset.download), (r) => `Downloaded ${r.fileName}`, exportOf(`${String(b.textContent).replace(/^Download /, '')} (.stemma.zip)`));
      for (const b of q('projects').querySelectorAll('[data-delete]')) b.onclick = (e) => {
        const permanently = e.shiftKey;
        if (!window.confirm(permanently ? `Delete ${b.dataset.name} for good? This cannot be undone.` : `Move ${b.dataset.name} to the trash? Free storage empties the trash.`)) return;
        run(() => noted(project({ action: 'delete', project: b.dataset.delete, permanently }), () => `# deleted project ${b.dataset.name}${permanently ? ' for good' : ''} (not replayed)`), (r) => deletedMsg({ ...r, deleted: b.dataset.name }));
      };
    } catch (err) { status(`Browser storage is unavailable: ${err.message}`); }
  }

  /**
   * A file step that cannot replay (it reads or writes the disk, or deletes): once it succeeds, the
   * session script gets a comment that says it happened.
   * @template T @param {Promise<T> | T} done @param {(r: T) => string} line @returns {Promise<T>}
   */
  async function noted(done, line) {
    const r = await done;
    session.noteLine(line(r));
    return r;
  }

  /**
   * The window that asks what to do with a project that is here already: 'both', 'replace', or null for Cancel, Escape and any
   * other way a browser closes it. It is over the Open window, which gets the focus back.
   * @param {import('../store/openingReport.js').ProjectHere} here @param {string} from @returns {Promise<'both' | 'replace' | null>}
   */
  const askPlace = (here, from) => new Promise((resolve) => {
    if (signal.aborted) { resolve(null); return; }
    /** @type {'both' | 'replace' | null} */
    let answer = null;
    q('place-said').innerHTML = placeQuestion(here, from).map((line) => `<p>${escapeHtml(line)}</p>`).join('');
    q('place-both').hidden = here.linked;
    q('place-both').onclick = () => { answer = 'both'; placeDialog.close(); };
    q('place-replace').onclick = () => { answer = 'replace'; placeDialog.close(); };
    q('place-cancel').onclick = () => placeDialog.close();
    placeDialog.onclose = () => resolve(answer);
    placeDialog.showModal();
    q(here.linked ? 'place-cancel' : 'place-both').focus(); // never Replace
  });

  /** The questions, one at a time: a second open that has to ask waits for the answer to the first. @type {Promise<unknown>} */
  let asked = Promise.resolve();

  /**
   * Open files from this computer, and ask before that puts away work saved here that they do not have (#1349). Cancel opens
   * nothing. The one here is looked at again after Replace, so where another tab saved it meanwhile the question comes again.
   * @template T @param {(req: never) => Promise<T>} open files.openFiles, openZip or openGlyphs @param {Record<string, unknown>} req @param {string} from the name of the file or folder
   */
  async function openAsking(open, req, from) {
    /** @type {{ replace?: string, beside?: true }} */
    let place = {};
    for (;;) {
      try { return await open(/** @type {never} */ ({ ...req, discard: true, ...place })); } catch (err) {
        const { here } = /** @type {{ here?: import('../store/openingReport.js').ProjectHere }} */ (err);
        if (!here) throw err;
        const before = session.font, clean = !files.dirty(), question = asked.then(() => askPlace(here, from));
        asked = question.catch(() => null);
        const answer = await question;
        // The page goes on behind the window: what the agent changed meanwhile, a reference it kept too, is not dropped without a question of its own.
        if (!answer || ((clean || session.font !== before) && !confirmDiscard())) throw Object.assign(new Error(`Not opened. ${here.name ?? 'The project'} in this browser is as it was.`), { declined: true });
        place = answer === 'both' ? { beside: true } : { replace: here.seen };
      }
    }
  }

  /** Actions under way, and those of them that open a font. */
  let running = 0, landing = 0;
  /** What the Open window says while an action runs. */
  const working = () => (landing ? 'Opening…' : running ? 'Working…' : '');
  /** An open replaces the font when it lands, so until then the window stays: work done behind it would be lost. */
  const holdWindow = (/** @type {number} */ by) => { landing += by; q('open-close').disabled = landing > 0; };
  /**
   * Run one action and show its result in the status line. `failure` names the action and what it reads or writes
   * (the file, folder or project an open reads, the font a save writes, the copy Save as makes, the folder a link
   * keeps): an action that throws is passed to onFailed, which keeps it where it stays (the Problems UI, #486 and
   * #491), and so is an export (#1090). The Open window stays while its action runs, takes no second one, and closes on
   * a font that opened, not before; a delete, a download or an open that failed leaves it there with what happened. A delete or freeing storage passes none, and a cancelled picker (AbortError) never is.
   * @param {() => Promise<any>} fn @param {(r: any) => string} msg
   * @param {{ action: 'open' | 'save' | 'save as' | 'link' | 'export', file: string | (() => string) }} [failure]
   */
  async function run(fn, msg, failure) {
    closeMenus();
    const opens = failure?.action === 'open' ? 1 : 0;
    running++;
    q('all-said').hidden = true; // it was of an earlier action
    holdWindow(opens);
    if (openDialog.open) q('open-said').textContent = working();
    try {
      const r = await fn();
      if (r?.opened) openDialog.close();
      if (r) status(msg(r)); else if (openDialog.open) q('open-said').textContent = '';
      if (r?.opened) onOpened(session.font);
      refreshProjects();
      showState();
      return r;
    } catch (thrown) {
      const err = /** @type {Error & { side?: string, declined?: boolean }} */ (thrown);
      // A cancelled picker is the page's AbortError; a worker's refusal named AbortError is still a failure.
      if (openDialog.open) q('open-said').textContent = '';
      if (err.declined) status(err.message);
      else if (err.name !== 'AbortError' || err.side === 'worker') {
        status(err.message);
        if (failure) onFailed({ action: failure.action, file: typeof failure.file === 'function' ? failure.file() : failure.file, error: err });
      }
      // A save that wrote the browser copy but not the folder, or a link rolled back, changes the save state too.
      showState();
      return null;
    } finally {
      running--;
      holdWindow(-opens);
      if (landing && openDialog.open) q('open-said').textContent = working(); // why the window still stays
    }
  }

  // The status line is cut at its end, so what a save kept comes first; tell shows the whole notice, so it is not said here again.
  const keptMsg = (r) => (r.kept ? `${r.kept === 1 ? '1 file kept as it was' : `${r.kept} files kept as they were`} in originals/` : '');
  const savedMsg = (r) => [
    keptMsg(r),
    `Saved ${r.saved} in this browser (${r.filesChanged} file${r.filesChanged === 1 ? '' : 's'} changed)`,
    r.linked && (r.conflicts ? `${r.conflicts.length} file(s) changed on disk were not overwritten: ${r.conflicts.slice(0, 3).join(', ')}` : `synced to ${r.linked}`),
    !r.kept && r.notice,
  ].filter(Boolean).join(' · ');
  const openedMsg = (r) => {
    console.info('[stemma] open report', r);
    return openedMessage(r);
  };

  const deletedMsg = (r) => `Deleted ${r.deleted}${r.permanently ? '' : ' (in the trash until Free storage)'}`;
  const freedMsg = (r) => [
    `Emptied the trash (${r.trashEmptied} item${r.trashEmptied === 1 ? '' : 's'})`,
    r.removed.length && `removed ${r.removed.length} unfinished cop${r.removed.length === 1 ? 'y' : 'ies'}`,
    r.kept.length && `kept ${r.kept.map((k) => `${k.id} (${k.why})`).join(', ')}`,
  ].filter(Boolean).join(' · ');
  q('download-all').onclick = downloadAll;
  q('free-storage').onclick = () => run(() => noted(project({ action: 'free' }), () => '# freed storage (not replayed)'), freedMsg);

  for (const it of extraItems) /** @type {HTMLElement} */ (el.querySelector(`[data-extra="${CSS.escape(it.act)}"]`)).onclick = () => { closeMenus(); it.run(); };

  const save = () => run(() => session.recorded('save', () => project({ action: 'save' })), savedMsg, { action: 'save', file: fontName });
  q('save').onclick = save;
  const copyDialog = q('copy-dialog');
  const copyName = copyDialog.querySelector('input[name="family"]');
  const nameError = copyDialog.querySelector('#copy-name-error');
  const clearError = () => {
    nameError.hidden = true;
    copyName.removeAttribute('aria-invalid');
    copyName.removeAttribute('aria-describedby');
  };
  copyName.addEventListener('invalid', (/** @type {Event} */ e) => {
    e.preventDefault();
    nameError.hidden = false;
    nameError.replaceChildren('Enter a family name. Spaces alone don’t count.');
    copyName.setAttribute('aria-invalid', 'true');
    copyName.setAttribute('aria-describedby', nameError.id);
    copyName.focus();
  }, { signal });
  copyName.addEventListener('input', () => { if (copyName.validity.valid) clearError(); }, { signal });
  /** Show a dialog. It gives focus back to what had it, which has to be there still: the menu's button, not a row of the shut menu. @param {HTMLDialogElement} dialog */
  const show = (dialog) => {
    closeMenus();
    /** @type {HTMLElement} */ (el.querySelector('[data-menu="app"] > summary')).focus();
    dialog.showModal();
  };
  q('save-as').onclick = () => { clearError(); show(copyDialog); };
  q('show-open').onclick = () => { q('open-said').textContent = working(); show(openDialog); refreshProjects(); };
  q('open-close').onclick = () => openDialog.close();
  openDialog.addEventListener('cancel', (/** @type {Event} */ e) => { if (landing) e.preventDefault(); }, { signal });
  // However else a browser closes it (a second back gesture, say), it is there again, but not over the window that asks, which would be out of reach.
  openDialog.addEventListener('close', () => { if (!landing) q('all-said').hidden = true; else if (!placeDialog.open) openDialog.showModal(); }, { signal });
  for (const act of ['open-form', 'place-form']) q(act).onsubmit = (/** @type {SubmitEvent} */ e) => e.preventDefault();
  openDialog.addEventListener('click', (/** @type {MouseEvent} */ e) => {
    if (running && openDialog.open && !/** @type {Element} */ (e.target).closest('[data-act="open-close"]')) { e.preventDefault(); e.stopPropagation(); }
  }, { capture: true, signal });
  q('show-export').onclick = () => {
    for (const r of exportDialog.querySelectorAll('[name="stemma-format"]')) r.checked = r.value === format;
    showWeb();
    show(exportDialog);
    const on = exportDialog.querySelector('[name="stemma-format"]:checked');
    on?.focus();
    on?.closest('label')?.scrollIntoView({ block: 'nearest' }); // the focus shows the button, not the words beside it
  };
  q('export-cancel').onclick = () => exportDialog.close();
  q('export-form').onsubmit = (/** @type {SubmitEvent} */ e) => {
    e.preventDefault();
    format = chosen();
    exportDialog.close();
    exportAs(format, q('export-web').checked === true && !q('export-web').disabled);
  };
  q('formats').onchange = showWeb;
  q('copy-cancel').onclick = () => copyDialog.close();
  const dialogs = [copyDialog, openDialog, exportDialog, placeDialog];
  signal.addEventListener('abort', () => { for (const d of dialogs) d.close(); });
  // The page's own shortcuts would act behind a dialog. The Enter that opened a window, still held, chooses nothing in it.
  for (const d of dialogs) d.addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => {
    e.stopPropagation();
    if (e.key === 'Enter' && e.repeat) e.preventDefault();
  }, { signal });
  q('copy-form').onsubmit = (/** @type {SubmitEvent} */ e) => {
    e.preventDefault();
    copyDialog.close();
    const name = copyName.value;
    run(() => session.recorded(`save --as ${quoteWord(name)}`, () => project({ action: 'copy', name })), (r) => { copyName.value = ''; return `${r.kept ? `${keptMsg(r)} · ` : ''}Saved a copy as ${r.familyName} (${r.saved}); ${r.copiedFrom ? 'the original is unchanged' : 'it is a new project'}`; }, name.trim() ? { action: 'save as', file: name.trim() } : undefined);
  };
  // The save state stays on show beside the menu.
  // It is derived from the files' state, which no view-state root carries, so it runs on every emit and
  // touches the DOM only when the text or the dot changes (P2).
  const showState = () => {
    const where = files.linked ? ` · linked to ${files.linked.name}` : '';
    const dirty = files.dirty();
    const text = files.projectId ? (dirty ? `Unsaved changes${where}` : `Saved${where}`) : (dirty ? 'Not saved yet' : '');
    const state = files.projectId ? (dirty ? 'unsaved' : 'saved') : (dirty ? 'new' : 'none');
    const node = q('save-state');
    const label = node.querySelector('[data-save-label]');
    if (label.textContent !== text) label.textContent = text;
    if (node.dataset.state !== state) {
      node.dataset.state = state;
      label.classList.toggle('visually-hidden', state === 'new');
      if (state === 'new') node.title = text;
      else node.removeAttribute('title');
    }
  };
  const unsubscribe = session.subscribe(() => showState());
  signal.addEventListener('abort', unsubscribe);
  q('open-folder').onclick = async () => {
    if (!confirmDiscard()) return;
    if (!canLink) { closeMenus(); q('dir-input').click(); return; }
    let folder = 'the folder';
    await run(async () => {
      const handle = await picker.showDirectoryPicker({ id: 'stemma', mode: 'readwrite' });
      folder = handle.name;
      // A .stemma folder stays linked: saves go back to it. A plain UFO folder is copied, never written.
      return noted(openAsking(files.openFiles, { files: await readDirectoryHandle(handle), handle }, handle.name), () => `# opened the folder ${handle.name} from disk (not replayed)`);
    }, openedMsg, opening(() => folder));
  };
  q('dir-input').onchange = async (e) => {
    await run(async () => noted(openAsking(files.openFiles, { files: await readFileList(e.target.files) }, e.target.files[0]?.webkitRelativePath?.split('/')[0] || 'the folder'), () => '# opened a folder from disk (not replayed)'), openedMsg, opening(() => e.target.files[0]?.webkitRelativePath?.split('/')[0] || 'the folder'));
    e.target.value = '';
  };
  // The theme rows are radios (APG menuitemradio, as the View menu's rows are checkboxes): the one checked is the theme
  // in force, read again each time the menu opens, and a choice applies at once and leaves the menu open.
  /** Check the row of the theme chosen; the page calls it when the theme changes elsewhere (another tab). */
  let showTheme = () => {};
  if (theme) {
    const radios = () => /** @type {HTMLInputElement[]} */ ([...q('theme').querySelectorAll('input[name="stemma-theme"]')]);
    // In forced colours the choice is set aside (src/ui/theme.js inEffect), and each row's title says so.
    showTheme = () => {
      const forced = Boolean(theme.forced?.());
      for (const r of radios()) {
        r.checked = r.value === theme.get();
        const row = /** @type {HTMLElement} */ (r.closest('label'));
        row.title = forced ? `${row.dataset.title}. Forced colors are on, so the colors of your computer show until they end` : `${row.dataset.title}`;
      }
    };
    showTheme();
    el.querySelector('details.app-menu')?.addEventListener('toggle', showTheme, { signal });
    for (const r of radios()) r.addEventListener('change', () => { if (r.checked) theme.set(/** @type {import('./theme.js').Theme} */ (r.value)); }, { signal });
  }
  /**
   * Open a file picked on this computer. The file of all projects is told by what is in it, and brings back those that are not
   * here: the open font stays, so only another file asks about unsaved changes, which is why that waits until one is picked.
   * @param {File} f @param {typeof files.openZip | typeof files.openGlyphs} open
   */
  const openPicked = (f, open) => run(async () => {
    const bytes = new Uint8Array(await f.arrayBuffer()), all = open === files.openZip ? await store.importProjects({ bytes }) : null;
    if (all) { session.noteLine(`# brought projects from ${f.name} (not replayed)`); return { all }; }
    if (!confirmDiscard()) throw Object.assign(new Error('Not opened. The open font is as it was.'), { declined: true });
    return noted(openAsking(open, { bytes, name: f.name }, f.name), () => `# opened ${f.name} from disk (not replayed)`);
  }, (r) => {
    if (!r.all) return openedMsg(r);
    // A button of the chat opens a file with the window shut. Over another window of this menu, such as the one that asks, it would leave that one out of reach.
    if (!dialogs.some((d) => d.open)) show(openDialog);
    return sayAll(broughtInSaid(r.all, f.name));
  }, opening(f.name));
  q('open-zip').onclick = () => { closeMenus(); q('zip-input').click(); };
  q('zip-input').onchange = async (e) => {
    const f = e.target.files[0];
    if (f) await openPicked(f, files.openZip);
    e.target.value = '';
  };
  q('open-glyphs').onclick = () => { closeMenus(); q('glyphs-input').click(); };
  q('glyphs-input').onchange = async (e) => {
    const f = e.target.files[0];
    // A zipped .glyphspackage opens like any zip: the store finds the package in it.
    if (f) await openPicked(f, /\.zip$/i.test(f.name) ? files.openZip : files.openGlyphs);
    e.target.value = '';
  };
  q('open-font').onclick = () => { closeMenus(); if (confirmDiscard()) q('font-input').click(); };
  q('font-input').onchange = async (e) => {
    const f = e.target.files[0];
    if (f) await run(async () => noted(files.openFont({ bytes: new Uint8Array(await f.arrayBuffer()), name: f.name, discard: true }), () => `# opened ${f.name} from disk (not replayed)`), openedMsg, opening(f.name));
    e.target.value = '';
  };
  if (canLink) q('link').onclick = () => {
    let folder = 'The folder';
    return run(async () => {
      const handle = await picker.showDirectoryPicker({ id: 'stemma', mode: 'readwrite' });
      folder = handle.name;
      return noted(files.link(handle), () => '# linked a folder on disk (not replayed)');
    }, savedMsg, { action: 'link', file: () => folder });
  };

  window.addEventListener('keydown', (e) => {
    // While a font opens, Escape is stopped wherever the focus is (a browser lets the second one past the cancel event), and
    // with the focus on the page no key reaches it, so nothing is done there that the open would replace.
    if (landing && openDialog.open) {
      if (e.key === 'Escape' && !placeDialog.open) e.preventDefault(); // Escape is Cancel in the window that asks
      if (!(placeDialog.open ? placeDialog : openDialog).contains(/** @type {Node} */ (e.target))) e.stopImmediatePropagation();
    }
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); if (!dialogs.some((d) => d.open)) save(); }
  }, { capture: true, signal });
  document.addEventListener('click', (e) => { if (!el.contains(/** @type {Node} */ (e.target))) closeMenus(); }, { signal });

  function confirmDiscard() {
    return !files.dirty() || window.confirm('Open another font? Changes since the last save will be lost.');
  }

  fillFormats();
  refreshProjects();
  showState();
  return { store, files, save, download, refreshFormats: fillFormats, showTheme: () => showTheme(), get linked() { return files.linked; }, dispose: () => { ac.abort(); delete session.sectionPicture; delete session.pictureAsked; } };
}

