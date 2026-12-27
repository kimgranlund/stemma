// Undo and redo in the text fields of an open dialog, done by the app (issue #1132; docs/design/bezier-editor-spec.md, 26 December 2026).
// A browser keeps one undo history for all the fields of a page, so its undo in a dialog could empty the chat box behind it.
//
//   mountDialogUndo({ keyOf, signal })   listens on the window; src/app.js keeps the same keys from the browser (harmsUnderModal)
//   createFieldHistory(notify)           the history of each field, without a DOM event, for the test

/** What a field held. @typedef {{ text: string, start: number, end: number }} State */
/** @typedef {{ value: string, selectionStart: number | null, selectionEnd: number | null, setSelectionRange: (start: number, end: number) => void }} Field */
/**
 * last: the field as the last event left it. arm: whether the next beforeinput looks for a write of the app. waiting: a
 * beforeinput had no input yet. run: the kind of typing that the last step is, and where it left the caret.
 * @typedef {{ last: State, done: State[], undone: State[], arm: boolean, waiting: boolean, composing: boolean, run: { kind: string, caret: number } | null }} History
 */

/** How many steps back a field keeps. */
const MOST = 200;
/** What can go on as one step: characters typed, or deleted one way. */
const RUNS = ['insertText', 'deleteContentBackward', 'deleteContentForward'];

/** @param {Field} f @returns {State} */
const stateOf = (f) => ({ text: f.value, start: f.selectionStart ?? f.value.length, end: f.selectionEnd ?? f.value.length });

/** @template {Field} F @param {(field: F, cmd: 'undo' | 'redo') => void} notify tells the page that an undo or a redo changed the field */
export function createFieldHistory(notify) {
  /** @type {WeakMap<F, History>} */
  const fields = new WeakMap();

  /** The field's history, begun anew when there is none or the app has written another text since. @param {F} field @param {boolean} [compare] */
  function historyOf(field, compare = true) {
    const had = fields.get(field);
    if (had && (!compare || had.composing || had.last.text === field.value)) return had;
    /** @type {History} */
    const h = { last: stateOf(field), done: [], undone: [], arm: true, waiting: false, composing: false, run: null };
    fields.set(field, h);
    return h;
  }

  /** Keep the last state as a step, if the text is another now. @param {F} field @param {History} h @param {string | undefined} kind the event's inputType; the clear button of a search field sends an event without one */
  function commit(field, h, kind) {
    const was = h.last, now = stateOf(field), caret = was.start === was.end;
    h.last = now;
    if (now.text === was.text) return;
    const nextWord = kind === 'insertText' && /\S/.test(now.text[now.end - 1] ?? '') && /\s/.test(now.text[now.end - 2] ?? '');
    if (!(h.run && h.run.kind === kind && caret && was.end === h.run.caret && !nextWord)) h.done.push(was);
    if (h.done.length > MOST) h.done.shift();
    h.undone = [];
    h.run = kind && RUNS.includes(kind) && (caret || kind === 'insertText') ? { kind, caret: now.end } : null;
  }

  return {
    /** The field got the focus, or a key or a press of the pointer is for it. @param {F} field @param {'focus' | 'key' | 'press'} by */
    look(field, by) {
      // In WebKit the browser's own redo sends a focus between a beforeinput and its input, with the text already changed.
      // That focus still arms the next beforeinput, as any does.
      historyOf(field, !(by === 'focus' && fields.get(field)?.waiting)).arm = true;
    },
    /** @param {F} field */
    before(field) {
      // WebKit sends both of a drag's before either input, so the second is not compared.
      const h = historyOf(field, fields.get(field)?.arm);
      if (h.arm && !h.composing) h.last = stateOf(field);
      h.arm = false;
      h.waiting = true;
    },
    /** A person's change is in the field. @param {F} field @param {string | undefined} kind its inputType @param {boolean} [composing] */
    changed(field, kind, composing = false) {
      const h = historyOf(field, false);
      h.waiting = false;
      h.arm = true;
      h.composing = composing;
      if (!composing) commit(field, h, kind);
    },
    /** @param {F} field */
    composed(field) {
      const h = fields.get(field);
      if (!h?.composing) return;
      h.composing = false;
      commit(field, h, 'composition');
    },
    /** Undo or redo one step; nothing at the end of the history or during a composition. @param {F} field @param {'undo' | 'redo'} cmd */
    step(field, cmd) {
      const h = historyOf(field), to = h.composing ? undefined : (cmd === 'undo' ? h.done : h.undone).pop();
      if (!to) return;
      (cmd === 'undo' ? h.undone : h.done).push(stateOf(field));
      field.value = to.text;
      field.setSelectionRange(to.start, to.end);
      Object.assign(h, { last: to, run: null, arm: true, waiting: false });
      notify(field, cmd);
    },
    /** Its dialog closed. @param {F} field */
    forget(field) { fields.delete(field); },
  };
}

/** @typedef {HTMLInputElement | HTMLTextAreaElement} TextField */

/**
 * @param {{ keyOf: (e: KeyboardEvent) => 'undo' | 'redo' | null, signal?: AbortSignal }} parts keyOf: which of the two a key asks for
 */
export function mountDialogUndo({ keyOf, signal }) {
  /** @type {ReturnType<typeof createFieldHistory<TextField>>} */
  const history = createFieldHistory((field, cmd) => field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: cmd === 'undo' ? 'historyUndo' : 'historyRedo' })));
  /** Do this for a text field of an open dialog. @template {Event} E @param {(field: TextField, e: E) => void} fn @returns {(e: Event) => void} */
  const inDialog = (fn) => (e) => {
    const t = e.target;
    if ((t instanceof HTMLTextAreaElement || (t instanceof HTMLInputElement && t.selectionStart !== null)) && t.closest('dialog:modal')) fn(t, /** @type {E} */ (e));
  };
  // On the way down, since a dialog may keep its keys to itself.
  const on = (/** @type {string} */ type, /** @type {(e: Event) => void} */ fn) => window.addEventListener(type, fn, { capture: true, signal });
  on('focusin', inDialog((field) => history.look(field, 'focus')));
  on('pointerdown', inDialog((field) => history.look(field, 'press')));
  on('keydown', inDialog((field, /** @type {KeyboardEvent} */ e) => {
    history.look(field, 'key');
    const cmd = keyOf(e);
    if (cmd) history.step(field, cmd);
  }));
  on('beforeinput', inDialog((field) => history.before(field)));
  // What a script sends is no change of a person's, this file's own event included.
  on('input', inDialog((field, /** @type {InputEvent} */ e) => { if (e.isTrusted) history.changed(field, e.inputType, e.isComposing); }));
  on('compositionend', inDialog((field) => history.composed(field)));
  on('close', (e) => { if (e.target instanceof HTMLDialogElement) for (const f of e.target.querySelectorAll('input, textarea')) history.forget(/** @type {TextField} */ (f)); });
}
