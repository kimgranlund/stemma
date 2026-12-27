// Compare four Select gestures on a fixed node and measure the peak across both adjoining cubics.
import { createSession } from '../src/agent/session.js';
import { createSampleFont } from '../src/data/sampleFont.js';
import { cubicAt, cubicExtrema } from '../src/core/geometry.js';
import { applyTrial, writeRecipe, wireCopy } from './drag.js';
import { readCrown } from './drag-proof.js';

const modes = [
  ['plain', 'Drag', 'Rotate the opposite handle'],
  ['mirror', 'Ctrl + Option / Alt + drag', 'Match both lengths'],
  ['angle', 'Option / Alt + drag', 'Keep the angle'],
  ['snap', 'Shift + drag', 'Snap the angle'],
];
const stages = { original: 'Original', preview: 'Preview', release: 'Released', undo: 'Undone' };
const initial = '64.72.bold.release.plain.detail';
const round = n => Math.round(n * 100) / 100;
const pair = p => round(p.x) + ', ' + round(p.y);

function step(id, left, up) {
  let dx = -left, dy = up;
  if (id === 'snap') {
    // Select constrains displacement before moveHandle snaps the handle itself.
    const unit = Math.PI / 4, angle = Math.round(Math.atan2(dy, dx) / unit) * unit;
    const length = Math.hypot(dx, dy);
    dx = length * Math.cos(angle);
    dy = length * Math.sin(angle);
  }
  const args = { id: 'h7', x: round(460 + dx), y: round(512 + dy) };
  if (id !== 'plain') args[id === 'angle' ? 'keepAngle' : id] = true;
  return { op: 'moveHandle', args };
}

function draw(box, layer, whole, bold) {
  const { points, top, handles, d, crown } = readCrown(layer);
  const peak = [points.slice(0, 4), points.slice(3)].flatMap(c =>
    [0, ...cubicExtrema(c, 'y'), 1].map(t => cubicAt(c, t))
  ).reduce((a, b) => a.y >= b.y ? a : b);
  const h = handles.get('h7'), opposite = handles.get('h9');
  const r = whole ? 10 : 6;
  const metrics = [
    ['Selected h7', pair(h)], ['Opposite h9', pair(opposite)],
    ['Length · tension', round(h.length) + ' · ' + h.tension.toFixed(2)], ['Opposite length', round(opposite.length)],
    ['Fixed n8', pair(top)], ['Peak', pair(peak)],
    ['Join', top.continuity], ['Turn', round(top.turnAngle) + '°'],
  ];
  box.innerHTML = `<svg viewBox="${whole ? '-50 -650 700 710' : '60 -662 480 330'}" role="img" aria-label="${bold ? 'Bold' : 'Light'} o, peak at ${pair(peak)}">
    <g transform="scale(1,-1)">
      <path data-dg-ink d="${d}"/>
      <path class="dg-old" d="M0 ${top.y}H600"/>
      <path class="dg-curve" d="${crown}"/>
      <path class="dg-arms" d="M${pair(h)}L${pair(top)}L${pair(opposite)}"/>
      ${points.map(p => `<g data-point="${p.id}" transform="translate(${p.x} ${p.y})">${p.id === 'n8'
        ? `<rect x="-${r}" y="-${r}" width="${2*r}" height="${2*r}"/>`
        : ['h7', 'h9'].includes(p.id) ? `<circle r="${r}"/>` : ''}</g>`).join('')}
      <circle class="dg-ring" cx="${peak.x}" cy="${peak.y}" r="${r * 1.65}"/>
      ${bold ? `<circle data-dg-grab cx="${h.x}" cy="${h.y}" r="${r * 4}"/>` : ''}
    </g></svg>
    <dl>${metrics.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>`;
  return { peak, opposite, h };
}

export function mountHandles(root) {
  const get = q => root.querySelector(q);
  const inputs = [get('[data-left]'), get('[data-up]')];
  const all = get('[data-dg-all]'), whole = get('[data-whole]'), command = get('[data-dg-command]');
  const trials = modes.map(([id, gesture, name]) => {
    const session = createSession({ font: createSampleFont(), glyph: 'o', master: 'm-bold' });
    session.canvas.setSelection(['h7']);
    const card = document.createElement('div');
    card.dataset.dgMode = id;
    card.innerHTML = `<div class="dg-title"><span>${gesture}</span><h3>${name}</h3></div>
      <div data-dg-weight="Bold"></div>
      <details><summary>Light <span></span></summary><div data-dg-weight="Light"></div></details>`;
    get('.dg-grid').append(card);
    return { session, id, card };
  });
  let stage, left, up, drag;
  const code = () => [left, up, all.checked ? 'both' : 'bold', stage, command.value, whole.checked ? 'whole' : 'detail'].join('.');
  function show(next, x = left, y = up, save = true) {
    stage = next;
    inputs[0].value = left = x;
    inputs[1].value = up = y;
    get('.dg-notice').textContent = '';
    const [a, b] = trials.map(({ session, card, id }) => {
      applyTrial(session, [step(id, x, y)], all.checked, stage);
      const bold = draw(card.querySelector('[data-dg-weight=Bold]'), session.layer, whole.checked, true);
      const light = draw(card.querySelector('[data-dg-weight=Light]'), session.glyph.layers['m-light'], whole.checked, false);
      card.querySelector('summary span').textContent = 'Peak Y ' + round(light.peak.y);
      return bold;
    });
    get('[data-dg-status]').textContent = stages[stage];
    get('[data-dg-edits]').textContent = trials[0].session.state.undoStack.length;
    get('[data-cancel]').disabled = stage !== 'preview';
    for (const button of root.querySelectorAll('[data-dg-stage]')) {
      if (button.dataset.dgStage === 'undo') button.disabled = stage !== 'release';
      else button.setAttribute('aria-pressed', String(button.dataset.dgStage === stage));
    }
    get('.dg-result').textContent = stage === 'original' || stage === 'undo'
      ? 'All four peaks start at n8. Both Bold handles are 160 units long.'
      : `Drag and mirror land at (${pair(a.h)}). Opposite lengths are ${round(a.opposite.length)} and ${round(b.opposite.length)} units. Both peaks reach Y ${round(a.peak.y)}.`;
    writeRecipe(get, step(command.value, x, y), all.checked, 'Move the right handle',
      [['length', 'h7'], ['length', 'h9'], ['continuity', 'n8'], ['isExtremum', 'n8']]);
    if (save) {
      const url = new URL(location.href);
      url.searchParams.set('handle-drag', code());
      url.hash = 'handle-drag';
      history.replaceState(null, '', url);
    }
  }
  function restore() {
    const value = new URL(location.href).searchParams.get('handle-drag') ?? initial;
    const valid = /^(3[2-9]|[4-8]\d|9[0-6])\.(3[2-9]|[4-8]\d|9[0-6])\.(bold|both)\.(original|preview|release|undo)\.(plain|mirror|angle|snap)\.(whole|detail)$/.test(value);
    const [x, y, scope, next, mode, view] = (valid ? value : initial).split('.');
    all.checked = scope === 'both';
    whole.checked = view === 'whole';
    command.value = mode;
    show(next, Number(x), Number(y), false);
    if (!valid) get('.dg-notice').textContent = 'Unknown proof. Showing the original 64 × 72 trial.';
  }
  for (const button of root.querySelectorAll('[data-dg-stage]')) {
    button.onclick = () => {
      show(button.dataset.dgStage);
      if (button.disabled) get('[data-dg-stage=release]').focus({ preventScroll: true });
    };
  }
  for (const input of inputs) {
    input.onkeydown = e => { if (e.key === 'Enter') input.blur(); };
    input.onchange = () => {
      if (input.validity.valid && input.value) show('release', ...inputs.map(i => i.valueAsNumber));
      else {
        input.value = input === inputs[0] ? left : up;
        get('.dg-notice').textContent = 'Enter a whole number from 32 to 96.';
      }
    };
  }
  for (const control of [all, whole, command]) control.onchange = () => show(stage);
  get('[data-reset]').onclick = () => show('release', 64, 72);
  get('[data-cancel]').onclick = () => show('original');

  // Capture on the stable grid because each preview replaces the drawing.
  const grid = get('.dg-grid');
  grid.onpointerdown = e => {
    if (drag || e.button !== 0 || !e.target.matches('[data-dg-grab]')) return;
    grid.setPointerCapture(e.pointerId);
    drag = { pointer: e.pointerId, x: e.clientX, y: e.clientY, scale: e.target.ownerSVGElement.getScreenCTM().a,
      stage, left, up, start: stage === 'original' || stage === 'undo' };
  };
  grid.onpointermove = e => {
    if (e.pointerId !== drag?.pointer) return;
    const dx = drag.x - e.clientX, dy = drag.y - e.clientY;
    if (!drag.moved && Math.hypot(dx, dy) < 1) return;
    drag.moved = true;
    const clamp = n => Math.max(32, Math.min(96, Math.round(n)));
    show('preview', clamp((drag.start ? 0 : drag.left) + dx / drag.scale),
      clamp((drag.start ? 0 : drag.up) + dy / drag.scale), false);
  };
  function end(cancel) {
    const start = drag;
    drag = null;
    if (!start?.moved) return;
    if (cancel) show(start.stage, start.left, start.up, false);
    else show('release');
  }
  grid.onpointerup = e => { if (e.pointerId === drag?.pointer) end(false); };
  grid.onpointercancel = grid.onlostpointercapture = e => { if (e.pointerId === drag?.pointer) end(true); };
  window.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (drag) end(true);
    else if (stage === 'preview' && root.contains(e.target)) show('original');
  });
  window.addEventListener('blur', () => end(true));
  window.addEventListener('popstate', () => { end(true); restore(); });
  wireCopy(root, 'handle-drag', code);
  restore();
}
