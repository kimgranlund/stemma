// How a saved script says that it puts a crossing where the two paths cross (#1358, docs/design/bezier-editor-spec.md). Up to 0.5.1 one
// on a curve with a handle on its node could be put up to 50 units away, and a later line can rest on it: a cut, a hatch, a selector.
//
//   crossingStop(script, before, err)  after a replayed line: the error it ends with where it met such a crossing and the script has no CROSSING_MARK, else null
//
// Which line met one is not told from what the line is: src/pathops/index.js counts them (secondTries), in the page and in its workers.
// A saved file gets the mark once, under its header (script.js file()), where the count rose since the file's start.

import { secondTries } from '../pathops/index.js';
import { CROSSING_MARK } from './scriptFile.js';

/**
 * It is said once for each header, since the binary runs the lines after it too. A line that failed for its own reason keeps its error, with this after it.
 * @param {{ knowsCrossings: () => boolean, readCrossings: (known: boolean) => void }} script @param {number} before secondTries() when the line began
 * @param {unknown} err what the line failed with, or null
 */
export function crossingStop(script, before, err) {
  if (secondTries() === before || script.knowsCrossings()) return null;
  script.readCrossings(true);
  const said = `this line ran, and met a crossing that the Stemma which saved this script may have put elsewhere, so the font may not be the one it gave. To take it as Stemma puts crossings now, put the line "${CROSSING_MARK}" under the header and run the script again on the font it starts from`;
  if (!(err instanceof Error)) return Object.assign(new Error(said), { crossing: true });
  err.message = `${err.message}\nAlso, ${said.replace('this line ran, and', 'this line')}`;
  return Object.assign(err, { crossing: true });
}
