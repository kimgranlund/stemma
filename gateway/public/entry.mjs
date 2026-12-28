// The Worker's entry (wrangler.toml, main). Cloudflare takes every export of this file for a handler or a class of
// its own, so only those two are here. built.mjs is written by build.mjs when the Worker is deployed.
import { createWorker } from './worker.mjs';
import built from './built.mjs';

export { Usage } from './usage.mjs';
export default createWorker(built);
