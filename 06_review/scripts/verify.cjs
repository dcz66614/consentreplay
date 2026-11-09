'use strict';
/**
 * P015-T012 `npm run verify` — static + unit gate for the frozen tree.
 *
 * Created by T012 (the command did not exist before; the T012 brief and
 * the T014 acceptance list both require it). Runs only checks that need
 * no browser and no network namespace:
 *   lint, typecheck, validate:schemas, test:contracts, test:unit,
 *   test:security, test:report-schema, test:golden, test:oracle, build
 * Exit 0 only if every step passes. Live checks (test:fixtures,
 * test:runner, test:integration, test:network, test:e2e, test:e2e-full-
 * chain, test:fault-injection, verify:network-isolation) are NOT run
 * here; they need real Chrome / unshare -rn and belong to the T011
 * evidence, re-run explicitly when a live re-verification is needed.
 *
 * Usage: node 06_review/scripts/verify.cjs   (or: npm run verify)
 */
const { spawnSync } = require('child_process');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');

const STEPS = [
  ['lint', ['run', 'lint']],
  ['typecheck', ['run', 'typecheck']],
  ['validate:schemas', ['run', 'validate:schemas']],
  ['test:contracts', ['run', 'test:contracts']],
  ['test:unit', ['run', 'test:unit']],
  ['test:security', ['run', 'test:security']],
  ['test:report-schema', ['run', 'test:report-schema']],
  ['test:golden', ['run', 'test:golden']],
  ['test:oracle', ['run', 'test:oracle']],
  ['build', ['run', 'build']],
];

let failed = null;
for (const [name, args] of STEPS) {
  console.log(`\n=== verify: ${name} ===`);
  const r = spawnSync('npm', args, { cwd: ROOT, stdio: 'inherit', shell: false });
  if (r.status !== 0) {
    console.error(`verify FAILED at step '${name}' (exit ${r.status})`);
    failed = name;
    break;
  }
  console.log(`--- verify: ${name} OK ---`);
}

if (failed) {
  console.error(`\nverify: FAILED (step '${failed}')`);
  process.exit(1);
}
console.log('\nverify: ALL STEPS PASSED');
