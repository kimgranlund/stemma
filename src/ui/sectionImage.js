// A picture of a section of the app as it is on screen (issue #1091), the whole of it where it scrolls. The section is copied with each
// element's computed style written on the copy, and the copy is drawn as an SVG image; nothing on the page is changed and nothing is sent.
//
//   sectionFile(section, { svg }) the file for a section of the list (imageSections.js): a .png, an .svg, or a .zip of several .png
//                                  sectionPng draws the PNG; sectionSvg copies a canvas's shapes
//
// The SVG is loaded from a data: URL. From a blob: URL, Chromium and WebKit refuse to read the canvas back (measured with Playwright
// 1.66, 26 December 2026: the comment of that day on issue #1091), as does a canvas higher than 65,535 pixels.

import { pieces } from './imageSections.js';
import { escapeHtml } from '../core/html.js';
import { zipTree } from '../store/glyphImages.js';
import { faceBytes } from './binaryFace.js';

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

/** An image as it is drawn on screen, as data. Its address may be gone: the chat lets go of a sent image's once it is drawn. @param {HTMLImageElement} img */
function pixelsOf(img) {
  if (!img.complete || !img.naturalWidth) return 'data:,';
  const box = img.getBoundingClientRect(), by = Math.min(1, Math.max((box.width * SCALE) / img.naturalWidth, (box.height * SCALE) / img.naturalHeight) || 1);
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(img.naturalWidth * by)), height: Math.max(1, Math.round(img.naturalHeight * by)) });
  /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d')).drawImage(img, 0, 0, canvas.width, canvas.height);
  try { return canvas.toDataURL(); } catch { return 'data:,'; } // one from elsewhere cannot be read
}

/** What a font is written as in CSS, less its letter spacing. @param {CSSStyleDeclaration} cs */
const fontOf = (cs) => ['font-style', 'font-weight', 'font-size', 'font-family', 'font-feature-settings', 'font-variation-settings', 'text-rendering'].map((p) => `${p}:${cs.getPropertyValue(p)}`).join(';');

/** The editor's own monospace face (src/vendor/paper-mono/README.md), which a picture carries as src/app.css names it. */
const MONO = new URL('../vendor/paper-mono/PaperMono-wght.woff2', import.meta.url).href;

/** The page's own faces that these fonts name, as rules, since an image has none of them: the editor's monospace, and those loaded from bytes (a built font's, in Samples). @param {string[]} fonts */
async function facesIn(fonts) {
  const names = new Set(fonts.flatMap((f) => [...f.matchAll(/stemma-build-\w+/g)].map((m) => m[0])));
  const rules = await Promise.all([...names].map(async (name) => {
    const bytes = faceBytes(name);
    return bytes ? `@font-face{font-family:"${name}";src:url("${await readAsData(new Blob([/** @type {BlobPart} */ (bytes)], { type: 'font/otf' }))}")}` : '';
  }));
  const mono = fonts.some((f) => f.includes('Paper Mono')) ? `@font-face{font-family:"Paper Mono";font-weight:100 800;src:url("${await dataOf(MONO)}")}` : '';
  return mono + rules.join('');
}

/**
 * How much closer to set the letters of a font in the picture, in px. WebKit draws no font the person installed inside an SVG image, so
 * the next of the list stands in; set to the same width, no line wraps or is cut that was not (measured with Playwright's WebKit, 26 December 2026).
 * @param {string} font @param {string} said some of what the section says in it, to measure by @param {string} faces the rules of the faces the picture brings along
 */
async function closer(font, said, faces) {
  const text = said.replace(/\s+/g, ' ').slice(0, 160).repeat(Math.ceil(80 / said.length)).trim(), style = `${font};position:absolute;white-space:pre;margin:0;padding:0;letter-spacing:0;color:#000`;
  const line = Object.assign(document.createElement('span'), { textContent: text });
  line.style.cssText = `${style};visibility:hidden;inset:0 auto auto 0`;
  document.body.append(line);
  const wide = line.getBoundingClientRect().width, high = Math.ceil(line.getBoundingClientRect().height), size = Math.ceil(wide * 1.5) + 8;
  line.remove();
  const mark = `<i style="display:inline-block;vertical-align:top;width:4px;height:${high}px;background:#f00"></i>`; // stands where the line ends, from its top, also where the font standing in is taller; raw px: raw colour: it is measured, never seen
  const img = new Image();
  img.src = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="${SVG}" width="${size}" height="${high}"><style>${faces}</style><foreignObject width="${size}" height="${high}"><div xmlns="${HTML}" style="${escapeHtml(style)}">${xmlSafe(escapeHtml(text))}${mark}</div></foreignObject></svg>`)}`;
  try { await img.decode(); } catch { return 0; } // then its letters stay as far apart as they were: the picture matters more
  const ctx = /** @type {CanvasRenderingContext2D} */ (Object.assign(document.createElement('canvas'), { width: size, height: 1 }).getContext('2d'));
  ctx.drawImage(img, 0, 0);
  const row = ctx.getImageData(0, 0, size, 1).data;
  let end = 0;
  for (let x = size - 1; x >= 0 && !end; x--) if (row[4 * x] > 200 && row[4 * x + 1] < 60 && row[4 * x + 3] > 200) end = x - 3;
  const by = end > 0 ? (wide - end) / [...text].length : 0;
  return Math.abs(by) < 0.02 ? 0 : by;
}

/** Add to the style written on a copy, as text: through `style` WebKit writes all of it anew and drops the rounding of corners. @param {Element} e @param {string} css */
const styled = (e, css) => e.setAttribute('style', `${e.getAttribute('style') ?? ''};${css}`);

/** Text as an XML file may hold it: without control characters, which no browser draws, and with a mark for half a character. @param {string} s */
const xmlSafe = (s) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|&#(x[0-8bcef]|x1[0-9a-f]|[0-8]|1[124-9]|2\d|3[01]);/gi, '').replace(/\p{Surrogate}/gu, '\ufffd');

/**
 * Move what is in the copy of a scrolled box to where it is scrolled to, since the picture of a box cannot scroll. With a sticky part
 * in it the content is moved by its margins, which the engine takes for a scroll and so keeps that part in place; a translation would take it along.
 * @param {HTMLElement} k @param {Element} box @param {boolean} sticky
 */
function scrolled(k, { scrollLeft, scrollTop }, sticky) {
  const flows = (/** @type {Element} */ kid) => sticky && !/(?:^|;)position:(absolute|fixed)/.test(kid.getAttribute('style') ?? '');
  for (const kid of k.children) {
    if (!flows(kid)) styled(kid, `translate:${-scrollLeft}px ${-scrollTop}px`);
    else if (scrollLeft) styled(kid, `margin-left:${(parseFloat(/(?:^|;)margin-left:([^;]*)/.exec(kid.getAttribute('style') ?? '')?.[1] ?? '') || 0) - scrollLeft}px`);
  }
  if (!sticky) return;
  const up = k.ownerDocument.createElement('div');
  up.setAttribute('style', `display:flow-root;height:0;margin-top:${-scrollTop}px`); // flow-root: its margin does not merge with the next one
  k.prepend(up);
}

/**
 * A copy of the section that looks as it does without the app's rules.
 * @param {Element} el @param {{ whole: boolean }} opts whole: at its full height, not only the part scrolled into view
 */
function copyOf(el, { whole }) {
  // The copy is made in a document of its own, which loads nothing.
  const bare = bareStyles(), apart = document.implementation.createHTMLDocument('');
  /** @type {string[]} */
  const rules = [];
  /** @type {Map<string, { copies: any[], said: string }>} the copies that hold text, and the start of what they say, by their font */
  const fonts = new Map();
  let n = 0, sticky = false; // sticky: whether a part that stays in place was met since the box around it began
  const written = (/** @type {CSSStyleDeclaration} */ cs, /** @type {CSSStyleDeclaration | null} */ base, /** @type {CSSStyleDeclaration | null} */ parent) => {
    let s = '';
    for (const p of cs) {
      if (p.startsWith('--')) continue; // WebKit lists the app's tokens too, on every element: 80 MB for a long proof, which it then does not load
      const v = cs.getPropertyValue(p);
      // Left out only where the copy has it anyway: a value of its own kind of element that its parent does not pass on another of.
      if (base && v === base.getPropertyValue(p) && (!parent || v === parent.getPropertyValue(p))) continue;
      s += `${p}:${p === 'width' || p === 'inline-size' ? roomy(v) : v};`;
    }
    return s;
  };
  /** @param {Node} node @param {CSSStyleDeclaration | null} parent @returns {Node | null} */
  const copy = (node, parent) => {
    if (node.nodeType === Node.TEXT_NODE) return apart.importNode(node);
    if (!(node instanceof Element)) return null;
    const cs = getComputedStyle(node);
    if (cs.display === 'none' || (node !== el && node.matches('script, style, iframe, title, #cmdk'))) return null; // ⌘K is where the picture is asked for
    let k = /** @type {any} */ (apart.importNode(node, false));
    if (node instanceof HTMLCanvasElement) k = Object.assign(apart.createElement('img'), { src: node.toDataURL() });
    if (node instanceof HTMLImageElement) { k.src = pixelsOf(node); k.removeAttribute('srcset'); }
    if (node instanceof HTMLInputElement) { k.setAttribute('value', node.value); k.toggleAttribute('checked', node.checked); }
    if (node instanceof HTMLOptionElement) k.toggleAttribute('selected', node.selected);
    for (const a of ['autofocus', 'id', 'name']) if (node.namespaceURI !== SVG) k.removeAttribute(a);
    // A control gets every value written: WebKit gives a button paddings of its own that a bare one does not report.
    k.setAttribute('style', written(cs, node.matches('button, input, select, textarea') ? null : bare.of(node), parent) + STILL + (node === document.activeElement ? 'outline:none;' : ''));
    const says = `${'placeholder' in node ? node.placeholder : ''}${[...node.childNodes].map((c) => (c.nodeType === Node.TEXT_NODE ? c.nodeValue : '')).join('')}`.trim();
    if (says) { const f = fontOf(cs), of = fonts.get(f) ?? { copies: [], said: '' }; of.copies.push(k); if (of.said.length < 400) of.said += `${says.slice(0, 100)} `; fonts.set(f, of); }
    for (const part of ['::before', '::after', '::placeholder']) {
      const ps = getComputedStyle(node, part);
      if (part === '::placeholder' ? !('placeholder' in node) : ['none', 'normal', ''].includes(ps.content)) continue;
      const name = `pic${n++}`;
      k.classList.add(name);
      rules.push(`.${name}${part}{${part === '::placeholder' ? `color:${ps.color};-webkit-text-fill-color:${ps.color};opacity:${ps.opacity};` : written(ps, null, null) + STILL}}`);
    }
    if (node instanceof HTMLTextAreaElement) k.textContent = node.value;
    const around = sticky;
    sticky = false;
    if (!(node instanceof HTMLTextAreaElement)) for (const c of node.childNodes) { const kid = copy(c, cs); if (kid) k.append(kid); }
    if ((node !== el || !whole) && (node.scrollTop || node.scrollLeft)) scrolled(k, node, sticky);
    // A box that scrolls keeps its sticky parts to itself; any other passes them on to the box around it.
    sticky = around || cs.position === 'sticky' || (sticky && cs.overflowY === 'visible' && cs.overflowX === 'visible');
    return k;
  };
  try { return { root: /** @type {any} */ (copy(el, null)), rules, fonts }; } finally { bare.done(); }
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
    return await readAsData(await (await fetch(url)).blob());
  } catch { return 'data:,'; }
}
/** @param {Blob} blob @returns {Promise<string>} */
const readAsData = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = no; r.readAsDataURL(blob); });

/** The images of a drawing, such as the one a glyph is traced over, as data. @param {Element} root */
const imagesInside = (root) => Promise.all([...root.querySelectorAll('image')].map(async (e) => e.setAttribute('href', await dataOf(e.getAttribute('href') ?? 'data:,'))));

/** The copy with everything it names inside it, and the size it is drawn at. @param {Element} el @param {boolean} whole */
async function prepared(el, whole) {
  const box = el.getBoundingClientRect(), width = Math.ceil(box.width), height = Math.ceil(whole ? Math.max(el.scrollHeight, box.height) : box.height);
  const { root, rules, fonts } = copyOf(el, { whole }), faces = await facesIn([...fonts.keys()]);
  await Promise.all([...fonts].map(async ([font, { copies, said }]) => {
    const by = await closer(font, said, /Paper Mono|stemma-build-/.test(font) ? faces : ''); // the files go only where one is drawn
    if (by) for (const k of copies) styled(k, `letter-spacing:${(parseFloat(/(?:^|;)letter-spacing:([^;]*)/.exec(k.getAttribute('style') ?? '')?.[1] ?? '') || 0) + by}px`);
  }));
  const all = [root, ...root.querySelectorAll('*')], styles = all.map((e) => e.getAttribute('style') ?? '');
  const data = await asData([...styles, ...rules]);
  const inside = (/** @type {string} */ css) => css.replace(URLS, (_, u) => `url("${data.get(u)}")`);
  for (const [i, e] of all.entries()) if (styles[i].includes('url(')) e.setAttribute('style', inside(styles[i]));
  await imagesInside(root);
  return { root, rules: [faces, ...rules.map(inside)], width, height, ground: groundOf(el) };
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
  styled(root, `box-sizing:border-box;width:${el.getBoundingClientRect().width}px;height:${height}px;max-height:none;min-height:0;margin:0;position:relative;inset:auto;translate:none;transform:none;overflow:hidden`);
  const holder = document.createElementNS(HTML, 'div'), sheet = document.createElementNS(HTML, 'style');
  sheet.textContent = rules.join('\n');
  holder.append(sheet, root);
  const body = xmlSafe(new XMLSerializer().serializeToString(holder));
  const { scale, heights } = pieces(height, SCALE, max);
  const files = [];
  let top = 0;
  for (const h of heights) {
    // The content is moved up, and not the view of it: with a viewBox that starts lower, WebKit draws the top again.
    const svg = `<svg xmlns="${SVG}" width="${width}" height="${h}"><foreignObject width="${width}" height="${h}"><div xmlns="${HTML}" style="height:${h}px;overflow:hidden"><div style="margin-top:${-top}px">${body}</div></div></foreignObject></svg>`;
    files.push({ bytes: await drawn(svg, width, h, scale, ground), width: width * scale, height: h * scale, scale });
    top += h;
  }
  return files;
}

/** @param {string} svg @param {number} width @param {number} height @param {number} scale @param {string} ground */
async function drawn(svg, width, height, scale, ground) {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  try { await img.decode(); } catch { throw new Error('export image: the browser could not draw this section, most likely because there is too much in it. Try with less in it, such as a shorter text in Proof'); }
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

/** Until what has just been opened is drawn: a pane draws its rows a frame after it shows. A tab in the background gets no frames, so it waits a moment instead. */
const settled = () => Promise.race([new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))), new Promise((ok) => setTimeout(ok, 250))]);

/**
 * The file to hand over for a section. @param {import('./imageSections.js').ImageSection} section @param {{ svg?: boolean, max?: number }} [opts]
 * @returns {Promise<{ fileName: string, bytes: Uint8Array | string, section: string, width?: number, height?: number, note?: string }>}
 */
export async function sectionFile(section, { svg = false, max } = {}) {
  await settled();
  const el = document.querySelector(section.find), box = el?.getBoundingClientRect();
  if (!el || !box?.width || !box.height) throw new Error(`export image: ${section.label} ${section.asSeen ? 'is not on screen' : 'is not on screen, or has nothing in it yet'}. First ${section.open}`);
  const name = `stemma-${section.id}`;
  if (svg) return { fileName: `${name}.svg`, bytes: await sectionSvg(el), section: section.id };
  const files = await sectionPng(el, { whole: !section.asSeen, max });
  if (files.length === 1) return { fileName: `${name}.png`, bytes: files[0].bytes, section: section.id, width: files[0].width, height: files[0].height, ...(section.note ? { note: section.note } : {}) };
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
  const box = stage.getBoundingClientRect();
  // Proof, Grid, Table or a reference comparison takes the stage's place and leaves it on the page: its copy would be missing or draw nothing.
  const none = !box.width || !box.height;
  if (none || getComputedStyle(stage).visibility !== 'visible') {
    // `scene letter` alone changes the half that was clicked last.
    const split = document.querySelector('#split-half'), way = !none ? 'close the reference comparison with Back to editor' : el === split ? 'run `scene split letter`' : `run ${split?.getBoundingClientRect().width ? '`scene focus main` and then ' : ''}\`scene letter\``;
    throw new Error(`export image: the glyph drawing is not on screen, so there are no shapes to give as SVG. First ${way}, or leave out --format svg for a PNG of what is there`);
  }
  const bare = bareStyles(), plain = plainColours();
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
    await imagesInside(root);
    const ground = document.createElementNS(SVG, 'rect');
    for (const [k, v] of Object.entries({ width: '100%', height: '100%', fill: plain(groundOf(stage)).colour })) ground.setAttribute(k, v);
    root.prepend(ground);
    return xmlSafe(new XMLSerializer().serializeToString(root));
  } finally { bare.done(); }
}
