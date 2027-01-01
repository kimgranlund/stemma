// What of the guide is published: the files its pages load, and no check, note or record. The site's build takes them for main's
// page (scripts/build-preview.mjs), and the review package for a named revision (build.mjs).
import { existsSync } from 'node:fs';
import { join, posix } from 'node:path';

export const runtime = [
  'index.html', 'guide.js', 'guide.css', 'identity.js', 'identity.css', 'cell.js', 'specimens.js', 'review.js',
  'type-tools.js', 'type-tools.css', 'spelling.js', 'tool-catalog.js', 'tool-studies.js',
  'font-entries.js', 'outline-entries.js', 'balance-entries.js',
  'inspect.js', 'inspect.css', 'trace.js', 'trace.css', 'inventory.js', 'inventory.css',
  'geometry.js', 'geometry.css', 'surfaces.js', 'surfaces.css', 'ownership.js', 'ownership.css',
  'materials.js', 'plates.js', 'materials.css', 'kit.js', 'kit.css', 'kit-index.js', 'kit-controls.js',
  'spacing.js', 'spacing.css', 'kerning.js', 'kerning.css',
  'alternate-sample.js', 'alternates.js', 'alternates.css',
  'accent-sample.js', 'accents.js', 'accents.css', 'shared.js', 'shared.css',
  'tension.js', 'tension.css', 'tension-proof.js',
  'continuity.js', 'continuity.css', 'continuity-proof.js',
  'handles.js', 'drag.js', 'drag.css', 'drag-proof.js',
  'editors.html', 'editors.js', 'editors.css',
  'keys.js', 'keys.css', 'key-sample.html', 'key-sample.js',
  'states.js', 'states.css', 'key-routes.js', 'key-routes.css', 'state-proofs.js', 'state-matrix.js',
  'kit-inputs.js', 'kit-inputs.css', 'kit-shell.js', 'kit-shell.css', 'kit-drawing.js', 'kit-drawing.css',
  'coordinates.js', 'coordinates.css', 'evidence.js', 'evidence.css',
];

/** A guide file's text, its links to a document or a check turned to that file on GitHub at the revision. @param {string} text @param {string} tree @param {string} sha */
export function pinSources(text, tree, sha) {
  return text.replace(/href="([^"]+\.(?:md|mjs))"/g, (_, href) => {
    const path = posix.join('design-system', href);
    if (!/^(docs\/design|design-system)\/[\w.-]+$/.test(path) || !existsSync(join(tree, path))) {
      throw new Error('Missing source for ' + href);
    }
    return 'href="https://github.com/kimgranlund/stemma/blob/' + sha + '/' + path + '"';
  });
}
