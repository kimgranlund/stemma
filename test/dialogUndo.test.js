// The history of a dialog's text field (src/ui/dialogUndo.js, issue #1132): what one step is, in each order the browsers send
// their events. The browsers themselves are in scripts/dialog-keys-smoke.cjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFieldHistory } from '../src/ui/dialogUndo.js';

/** A field with a history, and what a person can do in it. */
function field(text = '') {
  /** @type {string[]} */
  const told = [];
  const f = { value: text, selectionStart: text.length, selectionEnd: text.length, /** @param {number} a @param {number} b */ setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; } };
  const h = createFieldHistory((/** @type {typeof f} */ _, cmd) => { told.push(cmd); });
  /** Change the text as a browser does, with its events or without the first. @param {string} kind @param {string} now @param {number} [caret] @param {{ key?: boolean, before?: boolean }} [how] */
  const change = (kind, now, caret = now.length, { key = true, before = true } = {}) => {
    if (key) h.look(f, 'key');
    if (before) h.before(f);
    f.value = now;
    f.setSelectionRange(caret, caret);
    h.changed(f, kind);
  };
  const type = (/** @type {string} */ s) => { for (const c of s) { const [a, b] = [f.selectionStart, f.selectionEnd]; change('insertText', f.value.slice(0, a) + c + f.value.slice(b), a + 1); } };
  const back = (times = 1) => { while (times--) { const [a, b] = [f.selectionStart, f.selectionEnd], from = a === b ? a - 1 : a; change('deleteContentBackward', f.value.slice(0, from) + f.value.slice(b), from); } };
  const go = (/** @type {'undo' | 'redo'} */ cmd) => { h.look(f, 'key'); h.step(f, cmd); return f.value; };
  h.look(f, 'focus');
  return { f, h, told, change, type, back, undo: () => go('undo'), redo: () => go('redo') };
}
/** Undo or redo until nothing changes: every text on the way. @param {() => string} step @param {string} from */
const all = (step, from) => { const out = [from]; for (;;) { const now = step(); if (now === out.at(-1)) return out; out.push(now); } };

test('typing is a step for each word, deleting one way is a step, and undo and redo stop at the ends', () => {
  const t = field();
  t.type('one two  three');
  t.back(3);
  assert.deepEqual(all(t.undo, t.f.value), ['one two  th', 'one two  three', 'one two  ', 'one ', '']);
  assert.deepEqual(all(t.redo, t.f.value), ['', 'one ', 'one two  ', 'one two  three', 'one two  th']);
  assert.deepEqual([t.f.selectionStart, t.told.length], [11, 8], 'the caret is back too, and the page is told of each step and of no more');
});

test('moving the caret, typing over a selection, a paste and another kind of deleting begin a step', () => {
  const t = field('ab');
  t.type('cd');
  t.f.setSelectionRange(1, 1);
  t.type('xy');
  assert.deepEqual(all(t.undo, t.f.value), ['axybcd', 'abcd', 'ab']);
  t.f.setSelectionRange(0, 2);
  t.type('zw');
  assert.equal(t.undo(), 'ab');
  assert.deepEqual([t.f.selectionStart, t.f.selectionEnd], [0, 2], 'the selection that was typed over is back');
  t.f.setSelectionRange(1, 1);
  t.change('insertFromPaste', 'aPPb', 3);
  t.type('q');
  t.back();
  t.change('deleteContentForward', 'aPP', 3);
  assert.deepEqual(all(t.undo, t.f.value), ['aPP', 'aPPb', 'aPPqb', 'aPPb', 'ab']);
});

test('a deleted selection is a step of its own, and typing after an undo does not go on with the step undone', () => {
  const t = field('abcd');
  t.f.setSelectionRange(2, 4);
  t.back(2);
  assert.deepEqual(all(t.undo, t.f.value), ['a', 'ab', 'abcd']);
  const u = field('abc');
  u.back();
  u.undo();
  u.f.setSelectionRange(2, 2);
  u.back();
  assert.deepEqual(all(u.undo, u.f.value), ['ac', 'abc']);
});

test('a change that names no kind is a step of its own, also when no typing goes on', () => {
  const t = field();
  t.type('ab');
  t.undo();
  t.redo();
  for (const now of ['', 'filled']) t.change(/** @type {any} */ (undefined), now);
  assert.deepEqual(all(t.undo, t.f.value), ['filled', '', 'ab', '']);
});

test('typing over a selection that ends where the typing was is a step', () => {
  const t = field();
  t.type('abc');
  t.f.setSelectionRange(0, 3);
  t.type('x');
  assert.deepEqual(all(t.undo, t.f.value), ['x', 'abc', '']);
});

test('a key that changes nothing keeps the redo, and a change drops it', () => {
  const t = field();
  t.type('a');
  t.undo();
  t.h.look(t.f, 'key');
  t.h.before(t.f); // Backspace in an empty field, in Chromium
  t.h.changed(t.f, 'deleteContentBackward');
  assert.equal(t.redo(), 'a');
  t.undo();
  t.type('b');
  assert.equal(t.redo(), 'b');
});

test('a drag inside one field goes back whole in either order of the events', () => {
  const drag = (/** @type {boolean} */ webkit) => {
    const t = field();
    t.type('one two');
    t.f.setSelectionRange(0, 4);
    t.h.look(t.f, 'press');
    t.h.before(t.f);
    t.f.value = 'two';
    if (!webkit) t.h.changed(t.f, 'deleteByDrag');
    t.h.before(t.f);
    t.f.value = 'twoone ';
    if (webkit) t.h.changed(t.f, 'deleteByDrag');
    t.h.changed(t.f, 'insertFromDrop');
    return all(t.undo, t.f.value);
  };
  assert.deepEqual(drag(true), ['twoone ', 'one two', 'one ', '']);
  assert.deepEqual(drag(false), ['twoone ', 'two', 'one two', 'one ', '']);
});

test('a text the app writes begins the history anew, whichever event comes next', () => {
  /** @type {[string, (t: ReturnType<typeof field>) => void][]} */
  const ways = [
    ['a key', (t) => t.type('!')], ['a focus', (t) => { t.h.look(t.f, 'focus'); t.type('!'); }], ['a press', (t) => { t.h.look(t.f, 'press'); t.type('!'); }],
    ['text with no key', (t) => t.change('insertText', 'draft!', 6, { key: false })],
  ];
  for (const [name, next] of ways) for (const nothing of [false, true]) {
    const t = field();
    t.type('mine');
    if (nothing) { t.h.look(t.f, 'key'); t.h.before(t.f); } // a key that changed nothing, whose beforeinput still waits
    t.f.value = 'draft';
    t.f.setSelectionRange(5, 5);
    if (nothing) t.h.look(t.f, 'focus');
    next(t);
    assert.deepEqual(all(t.undo, t.f.value), ['draft!', 'draft'], `${name}${nothing ? ', after a key that changed nothing' : ''}`);
  }
  const t = field();
  t.type('mine');
  t.f.value = 'draft';
  assert.equal(t.undo(), 'draft', 'undo alone writes nothing over it');
});

test('input with no beforeinput is a step from the state before it, and a focus halfway through a change is not one of the app', () => {
  const t = field('draft');
  t.change('insertText', 'draft and', 9, { key: false, before: false });
  assert.equal(t.undo(), 'draft');
  // The browser's own redo in WebKit, after the app wrote ab back.
  const w = field();
  w.type('ab');
  w.h.before(w.f);
  w.f.value = 'ababcabc';
  w.h.look(w.f, 'focus');
  w.h.changed(w.f, 'historyRedo');
  assert.deepEqual(all(w.undo, w.f.value), ['ababcabc', 'ab', '']);
});

test('a composition is one step at its end, does nothing on a key while it lasts, and leaves none when given up', () => {
  const t = field();
  t.type('a');
  const compose = (/** @type {string[]} */ texts) => { for (const text of texts) { t.h.look(t.f, 'key'); t.h.before(t.f); t.f.value = text; t.f.setSelectionRange(text.length, text.length); t.h.changed(t.f, 'insertCompositionText', true); } };
  compose(['a´', 'aé']);
  assert.deepEqual([t.undo(), t.told.length], ['aé', 0]);
  t.h.composed(t.f);
  t.h.composed(t.f);
  t.type('t');
  assert.deepEqual(all(t.undo, t.f.value), ['aét', 'aé', 'a', '']);
  t.redo();
  compose(['a´', 'a']);
  t.h.composed(t.f);
  assert.equal(t.redo(), 'aé', 'the redo is kept');
});

test('a field keeps 200 steps, its own alone, and none once its dialog closed', () => {
  const t = field(), other = { ...t.f, value: 'other' };
  for (let i = 0; i < 230; i++) t.change('insertFromPaste', `${i}`);
  t.h.look(other, 'key');
  t.h.step(other, 'undo');
  assert.equal(other.value, 'other');
  const back = all(t.undo, t.f.value);
  assert.deepEqual([back.length, back.at(-1)], [201, '29']);
  t.type('x');
  t.h.forget(t.f);
  assert.equal(t.undo(), '29x');
});
