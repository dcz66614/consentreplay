#!/usr/bin/env node
/**
 * P015-T001 S0 preflight: checks the environment and fixture before a run.
 * Exits non-zero on any failed check. No browser launch, no network.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const EVID = path.join(ROOT, '07_evidence', 's0');
const FIX = path.join(ROOT, '04_fixtures', 's0-minimal');
const CHROME = path.join(
  process.env.HOME || '/home/hatch',
  '.cache/ms-playwright/chromium-1254/chrome-linux64/chrome'
);

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok: !!ok, detail: detail || '' });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}

function sh(cmd) {
  try {
    return execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (e) {
    return null;
  }
}

function main() {
  fs.mkdirSync(EVID, { recursive: true });
  const nodeOk = /^v(2[4-9]|[3-9][0-9])\./.test(process.version);
  check('node >= 24', nodeOk, process.version);

  let pwOk = false;
  let pwVer = '';
  try {
    pwVer = require('playwright-core/package.json').version;
    pwOk = pwVer === '1.65.0';
  } catch (e) {}
  check('playwright-core 1.65.0 resolvable', pwOk, pwVer);

  const chromeVer = fs.existsSync(CHROME) ? sh(`"${CHROME}" --version`) : null;
  check('bundled chromium executable', !!chromeVer, chromeVer || CHROME);

  const unshare = sh('unshare -rn sh -c "ip link set lo up; ip -brief addr"');
  check('unshare -rn loopback-only netns works', !!unshare && unshare.trim().startsWith('lo'), unshare ? unshare.trim().split('\n')[0] : 'unshare failed');

  const portsFree = [8901, 8902].every((p) => {
    const out = sh(`ss -ltn | grep -E ':${p} '`);
    return !out;
  });
  check('ports 8901/8902 free', portsFree);

  const fixturePath = path.join(FIX, 'fixture.json');
  let fixtureOk = false;
  let fixtureDetail = '';
  if (fs.existsSync(fixturePath)) {
    try {
      const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
      const sums = fs.readFileSync(path.join(FIX, 'SHA256SUMS.txt'), 'utf8').trim().split('\n');
      fixtureOk = Object.values(fixture.packages).every((p) => {
        const file = path.join(FIX, p.crx);
        if (!fs.existsSync(file)) return false;
        const sha = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
        return sha === p.crxSha256 && sums.some((s) => s.startsWith(p.crxSha256));
      });
      fixtureDetail = `extension id ${fixture.extensionId}`;
    } catch (e) {
      fixtureDetail = String(e.message);
    }
  } else {
    fixtureDetail = 'fixture.json missing (run build-fixture first)';
  }
  check('fixture CRX files + SHA-256 match fixture.json', fixtureOk, fixtureDetail);

  const allOk = checks.every((c) => c.ok);
  fs.writeFileSync(
    path.join(EVID, 's0-preflight.json'),
    JSON.stringify({ at: new Date().toISOString(), allOk, checks }, null, 2) + '\n'
  );
  console.log(allOk ? 'PREFLIGHT PASS' : 'PREFLIGHT FAIL');
  process.exit(allOk ? 0 : 1);
}

main();
