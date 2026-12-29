// Write src/vendor/woff2-encoder/index.js from the published woff2-encoder 2.0.0, with Stemma's one change (issue #1197).
//
//   npm pack woff2-encoder@2.0.0, unpack it in an empty folder of its own, then:
//   node scripts/vendor-woff2.mjs <folder>/package/dist/index.js
//
// The change: the published loader starts its WebAssembly in a promise that only a good start settles, so after a failed
// one every call waits for ever, and Node stops on the rejection nobody took. Here the promise takes the failure.
// Nothing is fetched. A file with another hash is refused, so an update starts with reading the new loader.

import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

/** SHA-256 of dist/index.js as published. */
export const PUBLISHED = '609dbdd9545918919a598ec6154d9c0e1e0348de16cf4ce1f2771accd5aeb866';
const FROM = 'let C=new Promise(A=>{g({onRuntimeInitialized(){A(this)}})});';
const TO = 'let C=new Promise((A,B)=>{g({onRuntimeInitialized(){A(this)}}).catch(B)});C.catch(()=>{});';

const sha256 = (/** @type {string} */ text) => createHash('sha256').update(text).digest('hex');
const swap = (/** @type {string} */ text, /** @type {string} */ from, /** @type {string} */ to) => {
  const parts = text.split(from);
  if (parts.length !== 2) throw new Error(`the loader's line is there ${parts.length - 1} times, not once`);
  return parts.join(to);
};

/** The published file with the change. @param {string} text */
export function changed(text) {
  if (sha256(text) !== PUBLISHED) throw new Error('This is not the dist/index.js of woff2-encoder 2.0.0. Read its loader before you change PUBLISHED.');
  return swap(text, FROM, TO);
}

/** The vendored file with the change taken out: the published one. @param {string} text */
export const published = (text) => swap(text, TO, FROM);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , file] = process.argv;
  if (!file) throw new Error('usage: node scripts/vendor-woff2.mjs <package>/dist/index.js');
  const text = changed(await readFile(file, 'utf8'));
  await writeFile(fileURLToPath(new URL('../src/vendor/woff2-encoder/index.js', import.meta.url)), text);
  console.log(`src/vendor/woff2-encoder/index.js: sha256 ${sha256(text)}`);
}
