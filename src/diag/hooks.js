// Browser glue for the problems buffer: uncaught errors and unhandled promise
// rejections on the page become "page" entries. Takes the window as an
// argument so tests pass a fake one.
//
// An edit that is refused because of a quadratic curve is an answer, not a fault: whichever key, field or button
// asked for it, onRefused gets its words for the status line, and no problem is filed (#1335).

import { QuadraticRefusal } from '../core/registry.js';

/** @param {{ record: (problem: object) => unknown }} diagnostics @param {{ addEventListener: Function, removeEventListener: Function }} [win] @param {(message: string) => void} [onRefused] */
export function installGlobalCapture(diagnostics, win = globalThis, onRefused) {
  const refused = (/** @type {Event} */ e, /** @type {unknown} */ err) => {
    if (!onRefused || !(err instanceof QuadraticRefusal)) return false;
    e.preventDefault(); // the browser's console would call it uncaught
    onRefused(err.message);
    return true;
  };
  const onError = (e) => {
    // A resource that failed to load fires error on the element, not the window; only script errors carry a message.
    if (!e?.message && !e?.error) return;
    // A browser's notice, not a failure: a ResizeObserver callback changed a size it watches (the glyph cells set their
    // own height), and the browser reports that size in the next frame instead.
    if (!e.error && /^ResizeObserver loop /.test(e.message)) return;
    const err = e.error;
    if (refused(e, err)) return;
    diagnostics.record({
      source: 'page', message: err?.message ? `${err.name ?? 'Error'}: ${err.message}` : e.message,
      stack: err?.stack ?? (e.filename ? `at ${e.filename}:${e.lineno}:${e.colno}` : undefined),
    });
  };
  const onRejection = (e) => {
    const r = e?.reason;
    if (refused(e, r)) return;
    diagnostics.record({ source: 'page', message: `Unhandled rejection: ${r?.message ?? String(r)}`, stack: r?.stack });
  };
  win.addEventListener('error', onError);
  win.addEventListener('unhandledrejection', onRejection);
  return () => { win.removeEventListener('error', onError); win.removeEventListener('unhandledrejection', onRejection); };
}
