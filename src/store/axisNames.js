// The axes of a designspace whose <axis> gives no tag or no name, or has a word every JavaScript object has for its tag: each gets the one it lacks as the file is opened, in the
// file's text before anything reads it, so that the places, the default master, the instances, the rules and the next save
// all call the axis the same (docs/design/stemma-project-folder.md, 29 December 2026, #1269).
//
//   no tag    the registered tag of its name, or one made from the name (Slab Width: SLAB)
//             (also for a tag such as constructor, which no font can have: it is too long, and a place on it is not found, #1277)
//   no name   the registered name of its tag, or the tag
//   neither   Axis 1, by its place in the list, and a tag made from that
//
// A dimension, a condition or a variable font's range with no name is on the axis that had none, where every other axis has
// both. An empty name or tag is what the file has, and stays.
//
// Exports: nameAxes.

import { elements, escapeAttr, firstElement } from '../formats/xml.js';
import { REGISTERED_AXES } from '../core/designspace.js';
import { quoteWord } from '../core/words.js';
import { wayTo } from './designspaceNumbers.js';

/** @import { XmlElement } from '../formats/xml.js' */
/** @typedef {import('./openingReport.js').OpeningProblem} OpeningProblem */

/** The first of some words that nothing has yet, or the last with a number after it. @param {string[]} words @param {Set<string>} taken @param {(word: string, n: number) => string} numbered */
function free(words, taken, numbered) {
  const found = words.find((w) => !taken.has(w));
  if (found !== undefined) return found;
  let n = 2;
  while (taken.has(numbered(words[words.length - 1], n))) n++;
  return numbered(words[words.length - 1], n);
}

/**
 * A tag for an axis by its name: the registered one, or a private one, which has capitals and digits alone and starts with a
 * capital (https://learn.microsoft.com/en-us/typography/opentype/spec/dvaraxisreg, checked 29 December 2026).
 * @param {string} name @param {Set<string>} taken
 */
function tagFor(name, taken) {
  const registered = Object.keys(REGISTERED_AXES).filter((t) => REGISTERED_AXES[t].toLowerCase() === name.trim().toLowerCase() || t === name.trim());
  const letters = name.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^[0-9]+/, '');
  return free([...registered, (letters || 'AXIS').slice(0, 4).padEnd(4, 'X')], taken, (tag, n) => tag.slice(0, 4 - String(n).length) + n);
}

/** Every element of some names below one. @param {XmlElement} el @param {string[]} names @returns {XmlElement[]} */
const below = (el, names) => elements(el).flatMap((c) => [...(names.includes(c.name) ? [c] : []), ...below(c, names)]);

/** Whether a tag is a word every object has: a table of places by tag would lose the place under it, or find what is none. @param {string | undefined} tag */
const isShared = (tag) => tag !== undefined && tag in Object.prototype;

/** Where an attribute stands in a start tag, its space before it too: from the end of the element's name on, one attribute after the other, so that no value is read as one. @param {string} text @param {number} from @param {string} name @returns {[number, number] | null} */
function spanOf(text, from, name) {
  const each = /\s*([^\s=/>]+)\s*=\s*("[^"]*"|'[^']*')/y;
  each.lastIndex = from;
  for (let start = from, m = each.exec(text); m; start = each.lastIndex, m = each.exec(text)) if (m[1] === name) return [start, each.lastIndex];
  return null;
}

/**
 * A designspace's text with a name and a tag on every axis, and a line for each that lacked one.
 * @param {string} file @param {string} text @param {XmlElement} root its root element @returns {{ text: string, problems: OpeningProblem[] }}
 */
export function nameAxes(file, text, root) {
  const axes = elements(firstElement(root, 'axes') ?? { children: [] }, 'axis');
  const lacking = axes.filter((a) => a.attrs.tag === undefined || a.attrs.name === undefined || isShared(a.attrs.tag));
  if (!lacking.length) return { text, problems: [] };
  /** What each axis is called, those named here too. */
  const called = new Map(axes.map((a) => [a, [a.attrs.tag, a.attrs.name].filter((v) => v !== undefined)]));
  /** @type {{ el: XmlElement, set: Record<string, string> }[]} */
  const edits = [];
  /** @type {OpeningProblem[]} */
  const problems = [];
  for (const el of lacking) {
    const { tag: hasTag, name: hasName } = el.attrs, odd = isShared(hasTag), noTag = odd || hasTag === undefined, noName = hasName === undefined, number = axes.indexOf(el) + 1;
    const others = axes.filter((a) => a !== el), taken = new Set(others.flatMap((a) => called.get(a) ?? []));
    const name = !noName ? hasName : free(hasTag === undefined ? [`Axis ${number}`] : [Object.hasOwn(REGISTERED_AXES, hasTag) ? REGISTERED_AXES[hasTag] : hasTag, hasTag], taken, (word, n) => `${word} ${n}`);
    const tag = noTag ? tagFor(name, taken) : hasTag;
    called.set(el, [tag, name]);
    // Which axis a number with no name is for is not to tell where another has no name either, or has a name and no tag.
    const isOnly = noName && others.every((a) => a.attrs.name !== undefined && a.attrs.tag !== undefined);
    const nameless = isOnly ? below(root, ['dimension', 'condition', 'axis-subset']).filter((d) => d.attrs.name === undefined) : [];
    edits.push({ el, set: { ...(noTag ? { tag } : {}), ...(noName ? { name } : {}) } }, ...nameless.map((d) => ({ el: d, set: { name } })));
    // Its name is given too: a tag's usual name goes with it when the tag is changed.
    const other = `tag=${free(['ABCD'], new Set([...taken, tag]), (word, n) => word.slice(0, 3) + n)} name=${quoteWord(name)}`;
    const at = (/** @type {string} */ k, /** @type {string} */ used) => ({ kind: /** @type {const} */ ('changed'), file, at: [...wayTo(root, el), k], ...(odd && k === 'tag' ? { was: hasTag } : {}), used });
    problems.push({
      file, problem: noName && !noTag && !tag.trim() ? `axis ${number} has a blank tag and no name, so it is now called ${JSON.stringify(name)}`
        : odd ? `${noName ? `axis ${number}, now called ${name},` : `the ${name} axis`} had the tag ${hasTag}, where a tag has one to four characters, so it now has ${tag}. To give it another, set it on the command line, for example: edit setAxis axis=${tag} ${other} -- Give the axis another tag`
        : noTag && noName ? `axis ${number} has no name and no tag, so it is now called ${name}, with the tag ${tag}. To call it something else, rename it in the Masters pane`
        : noTag ? `the ${name} axis has no tag, so it now has ${tag}. To give it another, set it on the command line, for example: edit setAxis axis=${tag} ${other} -- Give the axis another tag`
          : `the ${tag} axis has no name, so it is now called ${name}. To call it something else, rename it in the Masters pane`,
      fix: 'The next save writes that.', places: [...(noTag ? [at('tag', tag)] : []), ...(noName ? [at('name', name)] : [])], ...(odd ? { altered: true } : {}),
    });
  }
  let out = text;
  for (const { el, set } of edits.sort((a, b) => b.el.start - a.el.start)) {
    const at = el.start + 1 + el.name.length;
    // The tag it had goes, where it gets another.
    // Each of them: where an element gives a tag twice, the last one counts.
    for (let had = set.tag === undefined ? null : spanOf(out, at, 'tag'); had; had = spanOf(out, at, 'tag')) out = out.slice(0, had[0]) + out.slice(had[1]);
    out = out.slice(0, at) + Object.entries(set).map(([k, v]) => ` ${k}="${escapeAttr(v)}"`).join('') + out.slice(at);
  }
  return { text: out, problems };
}
