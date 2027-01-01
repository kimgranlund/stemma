// Module worker entry. Imports the same modules as the main thread, so a
// selector or measure behaves the same wherever it runs.

import { secondTries } from '../pathops/index.js';
import { handleTask } from './tasks.js';

self.onmessage = async (event) => {
  const { id, task } = event.data;
  // A worker counts for itself the crossings that were looked for a second time, and the page adds them (pool.js).
  const before = secondTries();
  try {
    // A picture is packed by the platform's own compressor, which answers later; every other task answers at once.
    const result = handleTask(task);
    self.postMessage({ id, ok: true, second: secondTries() - before, result: result instanceof Promise ? await result : result });
  } catch (err) {
    self.postMessage({ id, ok: false, second: secondTries() - before, error: { message: err.message, name: err.name, stack: err.stack } });
  }
};
