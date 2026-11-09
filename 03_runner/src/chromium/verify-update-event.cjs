'use strict';
/**
 * P015-T005 verify:update-event — acceptance CLI for the real update path.
 *
 * Usage:
 *   npm run verify:update-event -- --repeat=3
 *   npm run verify:update-event -- --fixture=F01 --repeat=3
 *   npm run verify:update-event -- --fixture=F08 --repeat=2
 *   node 03_runner/src/chromium/verify-update-event.cjs [--fixture=F01] [--repeat=3]
 *
 * Runs N sequential replays of one fixture in real Chrome (loopback-only
 * netns; re-execs under unshare -rn if needed) and verifies each:
 *  - replayStatus COMPLETE
 *  - update event: observed and valid when update.available=true
 *    (reason=update, previousVersion=V1, currentVersion=V2,
 *    observerInstrumented=true); correctly ABSENT when
 *    update.available=false (F08)
 *  - both Chrome launches used the SAME profile dir
 *  - the profile was removed after the run (defect #1: no stale profile
 *    may survive into the next run)
 *  - network isolation verified, positive control passed
 *
 * The "second invocation still 3/3 PASS" acceptance (MUSE_VERIFY.md
 * defect #1) is proven by running this command twice back to back;
 * each invocation uses fresh temp profiles, so a stale-profile bug
 * would fail the second invocation.
 *
 * Exit code: 0 = all runs PASS; 1 = any run FAIL; 2 = usage error.
 * Evidence: 07_evidence/t005/runs/verify-<fixture>-<timestamp>/
 * (per-run run-report.json + server logs + verify-summary.json).
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const RUNNER = require('./chromium-replay-runner.cjs');
const LAUNCHER = require('./chrome-launcher.cjs');

const args = process.argv.slice(2);
const ISOLATED = args.includes('--isolated');
LAUNCHER.ensureLoopbackNetns(process.argv);

function argValue(name, def) {
  const a = args.find((x) => x.startsWith(`${name}=`));
  return a ? a.split('=').slice(1).join('=') : def;
}

const FIXTURE_ID = argValue('--fixture', 'F01');
const REPEAT = Number(argValue('--repeat', '3')) || 3;

if (!/^F0[1-8]$/.test(FIXTURE_ID) || REPEAT < 1 || REPEAT > 10) {
  console.error('usage: node verify-update-event.cjs [--fixture=F01..F08] [--repeat=1..10]');
  process.exit(2);
}

async function main() {
  const fixtureDir = path.join(ROOT, '04_fixtures', FIXTURE_ID);
  const fixture = JSON.parse(fs.readFileSync(path.join(fixtureDir, 'fixture.json'), 'utf8'));
  const updateAvailable = fixture.update && fixture.update.available !== false;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const baseDir = path.join(ROOT, '07_evidence', 't005', 'runs', `verify-${FIXTURE_ID}-${stamp}`);
  fs.mkdirSync(baseDir, { recursive: true });
  console.log(`verify:update-event fixture=${FIXTURE_ID} updateAvailable=${updateAvailable} repeat=${REPEAT}`);
  console.log(`extension ${fixture.extensionId} ${fixture.packages.v1.version} -> ${fixture.packages.v2.version}`);

  const runs = [];
  for (let i = 1; i <= REPEAT; i++) {
    const runId = `verify-${FIXTURE_ID}-${i}`;
    const runDir = path.join(baseDir, `run-${i}`);
    console.log(`--- ${runId} ---`);
    const report = await RUNNER.runReplay({
      runId,
      fixtureId: FIXTURE_ID,
      v1Path: path.join(fixtureDir, 'v1.crx'),
      v2Path: path.join(fixtureDir, 'v2.crx'),
      updateAvailable,
      evidenceDir: runDir,
    });
    const checks = [];
    const check = (name, ok, detail) => {
      checks.push({ name, ok: !!ok, detail: detail || '' });
      console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`);
    };
    check('replay COMPLETE', report.replayStatus === 'COMPLETE', report.replayStatus);
    if (updateAvailable) {
      check(
        'real update event observed',
        report.updateEventObserved === true &&
          report.updateEvent !== null &&
          report.updateEvent.reason === 'update' &&
          report.updateEvent.previousVersion === fixture.packages.v1.version &&
          report.updateEvent.currentVersion === fixture.packages.v2.version &&
          report.updateEvent.observerInstrumented === true,
        report.updateEvent ? JSON.stringify(report.updateEvent) : 'no update event'
      );
    } else {
      check(
        'no update event, as designed (update.available=false)',
        report.updateEventObserved === false && report.updateEvent === null,
        report.updateEvent ? JSON.stringify(report.updateEvent) : 'none'
      );
    }
    check(
      'same profile for both launches',
      report.launchProfileDirs.length === (updateAvailable ? 2 : 1) &&
        report.launchProfileDirs.every((d) => d === report.profileDir),
      report.launchProfileDirs.join(', ')
    );
    check('profile removed after the run', !fs.existsSync(report.profileDir), report.profileDir);
    check('network isolation verified', report.networkIsolationVerified === true);
    check('positive control passed', report.canaryPositiveControlPassed === true);
    check('consent OPTED_OUT before and after', report.consentBefore === 'OPTED_OUT' && report.consentAfter === 'OPTED_OUT',
      `before=${report.consentBefore} after=${report.consentAfter}`);
    const runPass = checks.every((c) => c.ok);
    console.log(`${runId}: ${runPass ? 'PASS' : 'FAIL'} (${checks.filter((c) => c.ok).length}/${checks.length} checks)`);
    runs.push({ runId, pass: runPass, checks, reportPath: path.join(runDir, 'run-report.json') });
  }

  const allPass = runs.every((r) => r.pass);
  const summary = {
    fixtureId: FIXTURE_ID,
    updateAvailable,
    repeat: REPEAT,
    at: new Date().toISOString(),
    runs: runs.map((r) => ({ runId: r.runId, pass: r.pass })),
    verdict: allPass ? 'PASS' : 'FAIL',
  };
  fs.writeFileSync(path.join(baseDir, 'verify-summary.json'), JSON.stringify(summary, null, 2) + '\n');
  console.log(`\nverify:update-event ${FIXTURE_ID} x${REPEAT}: ${allPass ? 'PASS' : 'FAIL'} (${runs.filter((r) => r.pass).length}/${runs.length} runs)`);
  process.exit(allPass ? 0 : 1);
}

main().catch((e) => {
  console.error('FATAL', e);
  process.exit(2);
});
