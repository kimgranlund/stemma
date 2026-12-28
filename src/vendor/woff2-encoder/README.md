# woff2-encoder (vendored, with one change)

- Version 2.0.0, from the npm package `woff2-encoder` (`dist/index.js`), read 28 December 2026. Google's WOFF2 encoder and decoder as WebAssembly, held in the file. Source: https://github.com/itskyedo/woff2-encoder
- Licence: MIT (`LICENSE`, copied from the package).
- Changed: one expression of its loader. As published, a WebAssembly that does not start leaves every call waiting for ever, and stops a Node process with a rejection nobody took. Here each call is refused with the reason.
  - published: `let C=new Promise(A=>{g({onRuntimeInitialized(){A(this)}})});`
  - here: `let C=new Promise((A,B)=>{g({onRuntimeInitialized(){A(this)}}).catch(B)});C.catch(()=>{});`
- SHA-256 as published: `609dbdd9545918919a598ec6154d9c0e1e0348de16cf4ce1f2771accd5aeb866`. SHA-256 of this copy: `51284792356b33f82e09f84cb3ea0ceabc6d329884c04e21e031a376764803b8`. `test/woff2.test.js` checks both, the first with the change taken out again.
- Size: 1.0 MB, 423 KB gzipped. It starts its WebAssembly when it is imported, so only `src/export/woff2.js` imports it, when a font is first packed or unpacked.
- Added beside it: `index.d.ts`, its two functions, so `tsc` does not read the minified file.

To update: `npm pack woff2-encoder@<version>`, read the new loader, change `PUBLISHED` and the expression in `scripts/vendor-woff2.mjs`, run it on `package/dist/index.js`, and update this file and the hash in the test.
