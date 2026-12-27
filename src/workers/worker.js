// Module worker entry. Imports the same modules as the main thread, so a
// selector or measure behaves the same wherever it runs.

import { handleTask } from './tasks.js';

self.onmessage = async (event) => {
  const { id, task } = event.data;
  try {
    // A picture is packed by the platform's own compressor, which answers later; every other task answers at once.
    const result = handleTask(task);
    self.postMessage({ id, ok: true, result: result instanceof Promise ? await result : result });
  } catch (err) {
    self.postMessage({ id, ok: false, error: { message: err.message, name: err.name, stack: err.stack } });
  }
};
