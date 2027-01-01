// How a saved script says that it puts a crossing where the two paths cross (#1358, docs/design/bezier-editor-spec.md). Up to 0.5.1 one
// on a curve with a handle on its node could be put up to 50 units away, and a later line can rest on it: a cut, a hatch, a selector.
//
//   lookForCrossings(script)  as a replayed line starts; what it returns is called with the line's error, or null, as it ends, and gives the error
//                             it ends with where it met such a crossing and the script has no CROSSING_MARK, else null
//
// Which line met one is not told from what the line is: src/pathops/index.js counts them (secondTries), in the page and in its workers.
// A saved file gets the mark once, under its header (script.js file()), where the count rose since the file's start.

import { secondTries } from '../pathops/index.js';
import { CROSSING_MARK } from './scriptFile.js';

/** The scripts a line of which runs now. @type {WeakSet<object>} */
const running = new WeakSet();

/**
 * A line can run others: a ; b, a pipeline, command LINE. Only the outermost one is looked at, so what comes after a crossing in it runs as well.
 * It is said once for each header, since the binary runs the lines after it too. A line that failed for its own reason keeps its error, with this after it.
 * @param {{ knowsCrossings: () => boolean, readCrossings: (known: boolean) => void }} script
 * @returns {(err: unknown) => Error | null}
 */
export function lookForCrossings(script) {
  if (running.has(script)) return () => null;
  running.add(script);
  const before = secondTries();
  return (err) => { running.delete(script); return crossingStop(script, before, err); };
}

/** @param {{ knowsCrossings: () => boolean, readCrossings: (known: boolean) => void }} script @param {number} before @param {unknown} err */
function crossingStop(script, before, err) {
  if (secondTries() === before || script.knowsCrossings()) return null;
  script.readCrossings(true);
  const said = `this line ran, and met a crossing that the Stemma which saved this script may have put elsewhere, so the font may not be the one it gave. To take it as Stemma puts crossings now, put the line "${CROSSING_MARK}" under the header and run the script again on the font it starts from`;
  if (!(err instanceof Error)) return Object.assign(new Error(said), { crossing: true });
  err.message = `${err.message}\nAlso, ${said.replace('this line ran, and', 'this line')}`;
  return Object.assign(err, { crossing: true });
}
