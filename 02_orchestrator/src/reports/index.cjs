'use strict';
/**
 * P015-T010 CJS entry for the report serializer.
 * The serializer itself is dependency-free ESM (report-serializer.mjs)
 * so the same implementation can be bundled by Vite for the browser app.
 * Node consumers load it with: const s = await require('./index.cjs').loadSerializer();
 */
module.exports = {
  loadSerializer: () => import('./report-serializer.mjs'),
};
