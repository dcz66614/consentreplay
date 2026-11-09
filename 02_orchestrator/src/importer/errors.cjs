'use strict';
/**
 * P015-T004 package importer — typed error codes.
 *
 * Every failure raised by the importer modules carries a stable `code`
 * (and a human-readable `message`). Callers (T005 runner, T009 evaluator,
 * tests) branch on `code`, never on message text.
 *
 * Codes are grouped by layer:
 *   PACKAGE_*   import source / format detection
 *   DIRECTORY_* unpacked-directory import limits
 *   ZIP_*       safe ZIP extraction (zip-slip, bombs, corruption)
 *   CRX_*       Chrome CRX container parsing
 *   MANIFEST_*  manifest.json parsing and MV3 validation
 *   IDENTITY_*  V1/V2 identity and version verification
 */
class ImporterError extends Error {
  constructor(code, message, detail) {
    super(detail ? `${message} (${detail})` : message);
    this.name = 'ImporterError';
    this.code = code;
    if (detail !== undefined) this.detail = detail;
  }
}

function err(code, message, detail) {
  return new ImporterError(code, message, detail);
}

module.exports = { ImporterError, err };
