// A picture of a section of the app as it is on screen (issue #1091), the whole of it where it scrolls. The section is copied with each
// element's computed style written on the copy, and the copy is drawn as an SVG image; nothing on the page is changed and nothing is sent.
//
//   sectionFile(section, { svg }) the file for a section of the list (imageSections.js): a .png, an .svg, or a .zip of several .png
//                                  sectionPng draws the PNG; sectionSvg copies a canvas's shapes
//
// The SVG is loaded from a data: URL. From a blob: URL, Chromium and WebKit refuse to read the canvas back (measured with Playwright
// 1.66, 26 December 2026: the comment of that day on issue #1091), as does a canvas higher than 65,535 pixels.

import { IMAGE_SECTIONS, pieces } from './imageSections.js';
import { zipTree } from '../store/glyphImages.js';

const MAX_HEIGHT = 65_000, SCALE = 2;
const HTML = 'http://www.w3.org/1999/xhtml', SVG = 'http://www.w3.org/2000/svg';
/** What a still picture must not take from the screen: the caret, a ring of focus, and what moves. */
const STILL = 'caret-color:transparent;scrollbar-width:none;animation:none;transition:none;';
const URLS = /url\("((?!data:|#)[^"]+)"\)/g;

/** The computed style of a bare element of each kind, in a page without the app's rules. */
function bareStyles() {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden';
  document.body.append(frame);
  const doc = /** @type {Document} */ (frame.contentDocument);
  doc.open(); doc.write('<!doctype html><body>'); doc.close(); // without a doctype the engine lays out as pages of the 1990s did
  const win = /** @type {Window} */ (frame.contentWindow);
  /** @type {Map<string, CSSStyleDeclaration>} */
  const known = new Map();
  return {
    of(/** @type {Element} */ e) {
      const type = e.localName === 'input' ? e.getAttribute('type') : null, key = `${e.namespaceURI} ${e.localName} ${type}`;
      if (!known.has(key)) {
        const bare = doc.createElementNS(e.namespaceURI, e.localName);
        if (type) bare.setAttribute('type', type);
        if (e.namespaceURI === SVG && e.localName !== 'svg') { const svg = doc.createElementNS(SVG, 'svg'); svg.append(bare); doc.body.append(svg); } else doc.body.append(bare);
        known.set(key, win.getComputedStyle(bare));
      }
      return /** @type {CSSStyleDeclaration} */ (known.get(key));
    },
    done: () => frame.remove(),
  };
}

/** A length as the engine lays it out: the style gives fewer digits than it has, and a row a hair too narrow wraps. @param {string} v */
const roomy = (v) => v.replace(/^(\d+\.\d+)px$/, (_, n) => `${Number(n) + 0.01}px`);

/**
 * A copy of the section that looks as it does without the app's rules.
 * @param {Element} el @param {{ whole: boolean }} opts whole: at its full height, not only the part scrolled into view
 */
function copyOf(el, { whole }) {
  const bare = bareStyles();
  /** @type {string[]} */
  const rules = [];
  let n = 0;
  const written = (/** @type {CSSStyleDeclaration} */ cs, /** @type {CSSStyleDeclaration | null} */ base, /** @type {CSSStyleDeclaration | null} */ parent) => {
    let s = '';
    for (const p of cs) {
      const v = cs.getPropertyValue(p);
      // Left out only where the copy has it anyway: a value of its own kind of element that its parent does not pass on another of.
      if (base && v === base.getPropertyValue(p) && (!parent || v === parent.getPropertyValue(p))) continue;
      s += `${p}:${p === 'width' || p === 'inline-size' ? roomy(v) : v};`;
    }
    return s;
  };
  /** @param {Node} node @param {CSSStyleDeclaration | null} parent @returns {Node | null} */
  const copy = (node, parent) => {
    if (node.nodeType === Node.TEXT_NODE) return node.cloneNode();
    if (!(node instanceof Element)) return null;
    const cs = getComputedStyle(node);
    if (cs.display === 'none' || (node !== el && node.matches('script, style, iframe, #cmdk'))) return null; // ⌘K is where the picture is asked for
    let k = /** @type {any} */ (node.cloneNode(false));
    if (node instanceof HTMLCanvasElement) k = Object.assign(document.createElement('img'), { src: node.toDataURL() });
    if (node instanceof HTMLInputElement) { k.setAttribute('value', node.value); k.toggleAttribute('checked', node.checked); }
    if (node instanceof HTMLOptionElement) k.toggleAttribute('selected', node.selected);
    for (const a of ['autofocus', 'id', 'name']) if (node.namespaceURI !== SVG) k.removeAttribute(a);
    // A control gets every value written: WebKit gives a button paddings of its own that a bare one does not report.
    k.setAttribute('style', written(cs, node.matches('button, input, select, textarea') ? null : bare.of(node), parent) + STILL + (node === document.activeElement ? 'outline:none;' : ''));
    for (const part of ['::before', '::after', '::placeholder']) {
      const ps = getComputedStyle(node, part);
      if (part === '::placeholder' ? !('placeholder' in node) : ['none', 'normal', ''].includes(ps.content)) continue;
      const name = `pic${n++}`;
      k.classList.add(name);
      rules.push(`.${name}${part}{${part === '::placeholder' ? `color:${ps.color};-webkit-text-fill-color:${ps.color};opacity:${ps.opacity};` : written(ps, null, null) + STILL}}`);
    }
    if (node instanceof HTMLTextAreaElement) k.textContent = node.value;
    else for (const c of node.childNodes) { const kid = copy(c, cs); if (kid) k.append(kid); }
    // A scrolled box shows its content where it is scrolled to; the picture of a box cannot scroll, so the content is moved.
    if ((node !== el || !whole) && (node.scrollTop || node.scrollLeft)) for (const kid of k.children) kid.style.cssText += `;translate:${-node.scrollLeft}px ${-node.scrollTop}px;`;
    return k;
  };
  try { return { root: /** @type {any} */ (copy(el, null)), rules }; } finally { bare.done(); }
}

/** Every address a style names, as data. One from elsewhere is left out: a picture asks nobody for anything. @param {string[]} styles @returns {Promise<Map<string, string>>} */
async function asData(styles) {
  const urls = [...new Set(styles.flatMap((s) => [...s.matchAll(URLS)].map((m) => m[1])))];
  return new Map(await Promise.all(urls.map(async (u) => /** @type {[string, string]} */ ([u, await dataOf(u)]))));
}
/** @param {string} address @returns {Promise<string>} */
async function dataOf(address) {
  const url = new URL(address, document.baseURI);
  if (url.protocol === 'data:') return address;
  if (url.origin !== location.origin) return 'data:,';
  try {
    const blob = await (await fetch(url)).blob();
    return await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = no; r.readAsDataURL(blob); });
  } catch { return 'data:,'; }
}

/** The copy with everything it names inside it, and the size it is drawn at. @param {Element} el @param {boolean} whole */
async function prepared(el, whole) {
  const box = el.getBoundingClientRect(), width = Math.ceil(box.width), height = Math.ceil(whole ? Math.max(el.scrollHeight, box.height) : box.height);
  const { root, rules } = copyOf(el, { whole });
  const all = [root, ...root.querySelectorAll('*')], styles = all.map((e) => e.getAttribute('style') ?? '');
  const data = await asData([...styles, ...rules]);
  const inside = (/** @type {string} */ css) => css.replace(URLS, (_, u) => `url("${data.get(u)}")`);
  for (const [i, e] of all.entries()) if (styles[i].includes('url(')) e.setAttribute('style', inside(styles[i]));
  await Promise.all(all.filter((e) => e.localName === 'img' && e.src).map(async (e) => { e.src = await dataOf(e.src); e.removeAttribute('srcset'); }));
  return { root, rules: rules.map(inside), width, height, ground: groundOf(el) };
}

/** The colour a section stands on. @param {Element} el */
function groundOf(el) {
  let ground = 'transparent';
  for (let p = /** @type {Element | null} */ (el); p && /^(transparent|rgba\(.*, 0\))$/.test(ground); p = p.parentElement) ground = getComputedStyle(p).backgroundColor;
  return ground;
}

/** @param {Element} el @param {{ whole?: boolean, max?: number }} [opts] max: the most pixels a file is high */
async function sectionPng(el, { whole = true, max = MAX_HEIGHT } = {}) {
  const { root, rules, width, height, ground } = await prepared(el, whole);
  root.style.cssText += `;box-sizing:border-box;width:${el.getBoundingClientRect().width}px;height:${height}px;max-height:none;min-height:0;margin:0;position:relative;inset:auto;translate:none;transform:none;overflow:hidden;`;
  const holder = document.createElementNS(HTML, 'div'), sheet = document.createElementNS(HTML, 'style');
  sheet.textContent = rules.join('\n');
  holder.append(sheet, root);
  const body = new XMLSerializer().serializeToString(holder);
  const { scale, heights } = pieces(height, SCALE, max);
  const files = [];
  let top = 0;
  for (const h of heights) {
    const svg = `<svg xmlns="${SVG}" width="${width}" height="${h}" viewBox="0 ${top} ${width} ${h}"><foreignObject width="${width}" height="${height}">${body}</foreignObject></svg>`;
    files.push({ bytes: await drawn(svg, width, h, scale, ground), width: width * scale, height: h * scale, scale });
    top += h;
  }
  return files;
}

/** @param {string} svg @param {number} width @param {number} height @param {number} scale @param {string} ground */
async function drawn(svg, width, height, scale, ground) {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = Object.assign(document.createElement('canvas'), { width: width * scale, height: height * scale });
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  ctx.fillStyle = ground;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((/** @type {(b: Blob | null) => void} */ ok) => canvas.toBlob(ok, 'image/png'));
  if (!blob) throw new Error('export image: the browser could not make the picture; try a shorter section');
  return new Uint8Array(await blob.arrayBuffer());
}

/** What a shape's look is made of. As attributes, which every program that opens SVG reads, not only a browser. */
const LOOK = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'opacity', 'visibility', 'font-family', 'font-size', 'font-weight', 'text-anchor', 'dominant-baseline'];

/**
 * The file to hand over for a section. @param {import('./imageSections.js').ImageSection} section @param {{ svg?: boolean, max?: number }} [opts]
 * @returns {Promise<{ fileName: string, bytes: Uint8Array | string, section: string, width?: number, height?: number, note?: string }>}
 */
export async function sectionFile(section, { svg = false, max } = {}) {
  const el = document.querySelector(section.find), box = el?.getBoundingClientRect();
  if (svg && !section.svg) throw new Error(`export image: ${section.label} has no drawing to give as SVG; only ${IMAGE_SECTIONS.filter((x) => x.svg).map((x) => x.id).join(' and ')} can be SVG. Leave out --format svg for a PNG`);
  if (!el || !box?.width || !box.height) throw new Error(`export image: ${section.label} is not on screen. First ${section.open}`);
  const name = `stemma-${section.id}`;
  if (svg) return { fileName: `${name}.svg`, bytes: await sectionSvg(el), section: section.id };
  const files = await sectionPng(el, { whole: !section.asSeen, max });
  if (files.length === 1) return { fileName: `${name}.png`, bytes: files[0].bytes, section: section.id, width: files[0].width, height: files[0].height };
  const bytes = await zipTree(new Map(files.map((f, i) => [`${name}-${i + 1}.png`, f.bytes])));
  return { fileName: `${name}.zip`, bytes, section: section.id, note: `Too high for one picture: ${files.length} in the zip, from top to bottom` };
}

/** A colour as #rrggbb, and how much of it shows: a design program may not read the oklch() the app is written in. */
function plainColours() {
  const ctx = /** @type {CanvasRenderingContext2D} */ (Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true }));
  /** @type {Map<string, { colour: string, alpha: number }>} */
  const known = new Map();
  return (/** @type {string} */ v) => {
    if (!known.has(v)) {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = v;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      known.set(v, { colour: a ? `#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}` : 'none', alpha: Math.round((a / 255) * 100) / 100 });
    }
    return /** @type {{ colour: string, alpha: number }} */ (known.get(v));
  };
}

/** The drawing of a canvas: its shapes, with their look on them. @param {Element} el a section with a canvas in it @returns {Promise<string>} */
async function sectionSvg(el) {
  const stage = el.querySelector('svg.stage');
  if (!stage) throw new Error('export image: this section has no drawing to give as SVG; leave out --format svg');
  const box = stage.getBoundingClientRect(), bare = bareStyles(), plain = plainColours();
  /** @param {Element} node @param {CSSStyleDeclaration | null} parent @returns {Element | null} */
  const copy = (node, parent) => {
    const cs = getComputedStyle(node);
    if (cs.display === 'none') return null;
    const k = /** @type {Element} */ (node.cloneNode(false)), base = bare.of(node);
    for (const a of [...k.attributes]) if (/^(class|style|role|tabindex|aria-.*|data-.*)$/.test(a.name) || LOOK.includes(a.name)) k.removeAttribute(a.name);
    for (const p of LOOK) {
      const v = cs.getPropertyValue(p);
      if (v === base.getPropertyValue(p) && (!parent || v === parent.getPropertyValue(p))) continue;
      if ((p === 'fill' || p === 'stroke') && v !== 'none' && !v.startsWith('url(')) {
        const { colour, alpha } = plain(v);
        k.setAttribute(p, colour);
        if (alpha > 0 && alpha < 1) k.setAttribute(`${p}-opacity`, String(Math.round(alpha * Number(cs.getPropertyValue(`${p}-opacity`)) * 100) / 100));
      } else if (!k.hasAttribute(p)) k.setAttribute(p, v.replace(/^(-?[\d.]+)px$/, '$1'));
    }
    for (const c of node.childNodes) { const kid = c instanceof Element ? copy(c, cs) : c.nodeType === Node.TEXT_NODE ? c.cloneNode() : null; if (kid) k.append(kid); }
    return k;
  };
  try {
    const root = /** @type {Element} */ (copy(stage, null)), [w, h] = [Math.ceil(box.width), Math.ceil(box.height)];
    for (const [k, v] of Object.entries({ width: w, height: h, viewBox: stage.getAttribute('viewBox') ?? `0 0 ${w} ${h}` })) root.setAttribute(k, String(v));
    for (const img of root.querySelectorAll('image')) img.setAttribute('href', await dataOf(img.getAttribute('href') ?? 'data:,'));
    const ground = document.createElementNS(SVG, 'rect');
    for (const [k, v] of Object.entries({ width: '100%', height: '100%', fill: plain(groundOf(stage)).colour })) ground.setAttribute(k, v);
    root.prepend(ground);
    return new XMLSerializer().serializeToString(root);
  } finally { bare.done(); }
}
