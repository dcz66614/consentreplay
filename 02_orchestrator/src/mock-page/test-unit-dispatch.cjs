'use strict';
/**
 * P015-T008 `test:unit` dispatcher.
 *
 * Why this file exists: `npm run test:unit` was originally
 * `node 02_orchestrator/src/importer/test-unit.cjs` (T004), which
 * accepts only the filters `importer|manifest|all` and exits 2 on
 * anything else. The T008 task card requires
 * `npm run test:unit -- canary`, but the T008 brief forbids modifying
 * the importer directory — so the importer test file itself cannot
 * gain a `canary` branch. This dispatcher is the minimal honest
 * wiring: it routes `canary` to the T008 unit tests in this directory
 * and passes every other filter through to the importer test file
 * UNCHANGED (same command, same args, same exit code, same counts).
 *
 * Routing (frozen by this file; extended by T006 for `consent`):
 *   - `canary`   -> 02_orchestrator/src/mock-page/test-unit.cjs canary
 *   - `consent`  -> 02_orchestrator/src/probes/consent/test-unit.cjs consent (P015-T006)
 *   - `importer` -> 02_orchestrator/src/importer/test-unit.cjs importer
 *   - `manifest` -> 02_orchestrator/src/importer/test-unit.cjs manifest
 *   - `all` (or no filter) -> importer test-unit.cjs all (129 tests;
 *     UNCHANGED from T004 — `all` deliberately does NOT also run the
 *     canary/consent suites, so existing regression counts stay comparable).
 *   - anything else -> usage error, exit 2.
 */
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const IMPORTER_TEST = path.join(__dirname, '..', 'importer', 'test-unit.cjs');
const CANARY_TEST = path.join(__dirname, 'test-unit.cjs');
const CONSENT_TEST = path.join(__dirname, '..', 'probes', 'consent', 'test-unit.cjs');

function run(script, arg) {
  const r = spawnSync(process.execPath, [script, arg], { stdio: 'inherit' });
  if (r.error) {
    console.error(`test:unit dispatcher failed to spawn ${script}: ${r.error.message}`);
    process.exit(2);
  }
  process.exit(r.status === null ? 1 : r.status);
}

function main() {
  const filter = process.argv[2] || 'all';
  if (filter === 'canary') {
    run(CANARY_TEST, 'canary');
  } else if (filter === 'consent') {
    run(CONSENT_TEST, 'consent');
  } else if (filter === 'importer' || filter === 'manifest' || filter === 'all') {
    run(IMPORTER_TEST, filter);
  } else {
    console.log(`unknown filter: ${filter} (expected importer|manifest|canary|consent|all)`);
    process.exit(2);
  }
}

main();
