// What a pane that could not be drawn says, and that the Problems list hears of it (src/ui/didNotOpen.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { didNotOpen } from '../src/ui/didNotOpen.js';
import { createDiagnostics } from '../src/diag/capture.js';
import { installGlobalCapture } from '../src/diag/hooks.js';

test('a pane that does not open says what is kept and what to do, and its error reaches the diagnostics with the pane\'s name', () => {
  const win = new EventTarget(), diagnostics = createDiagnostics(), before = Object.getOwnPropertyDescriptor(globalThis, 'reportError');
  installGlobalCapture(diagnostics, win);
  // What a browser's reportError does: an error event on the window (https://developer.mozilla.org/en-US/docs/Web/API/Window/reportError, checked 30 December 2026).
  Object.defineProperty(globalThis, 'reportError', { configurable: true, value: (/** @type {Error} */ error) => win.dispatchEvent(Object.assign(new Event('error'), { error, message: error.message })) });
  try {
    const boom = new Error('boom');
    assert.equal(didNotOpen('Cuts', boom), 'Cuts did not open. Your font is not changed. Save it and reload the page. If this happens again, choose Report a problem… in the Stemma menu.');
    didNotOpen('Masters', 'no module');
    const [first, second] = diagnostics.view();
    assert.match(first.message, /Cuts did not open: boom/);
    assert.match(String(first.stack), /TestContext/); assert.doesNotMatch(String(first.stack), /at didNotOpen/, 'the stack is where it went wrong, not where it was told');
    assert.match(second.message, /Masters did not open: no module/);
  } finally { if (before) Object.defineProperty(globalThis, 'reportError', before); else delete (/** @type {any} */ (globalThis)).reportError; }
});
