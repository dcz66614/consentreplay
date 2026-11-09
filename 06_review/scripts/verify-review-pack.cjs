'use strict';
/**
 * P015-T012 `npm run verify:review-pack` — review-artifact integrity gate.
 *
 * Created by T012 (the command did not exist before; the T012 brief
 * requires it). Checks, without touching any product source:
 *   1. 06_review/REVIEW_INDEX.md exists and lists every row of
 *      REVIEW_COVERAGE.csv.
 *   2. All 8 REVIEW_PACK_XX.md files exist.
 *   3. REVIEW_COVERAGE.csv exists; every row's recorded SHA-256 matches
 *      the current bytes of the file (a mismatch means the file changed
 *      after the review — the review no longer covers the current bytes).
 *   4. 07_evidence/t012/REVIEW_REPORT_R1.md exists and contains the
 *      required sections (P0/P1/P2 counts, findings table, evidence).
 *   5. 07_evidence/t012/TASK_HANDOFF.md exists with a TASK_RESULT line.
 *   6. No P0 finding is recorded as open in the report (a P0 blocks
 *      acceptance; the check fails so the failure is visible).
 * Exit 0 only if every check passes.
 *
 * Usage: node 06_review/scripts/verify-review-pack.cjs
 *        (or: npm run verify:review-pack)
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const REVIEW = path.join(ROOT, '06_review');
const EVID = path.join(ROOT, '07_evidence', 't012');

let failures = 0;
function check(name, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) failures++;
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function parseCsv(text) {
  const rows = [];
  let cur = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { cur.push(field); field = ''; }
    else if (c === '\n') { cur.push(field); field = ''; rows.push(cur); cur = []; }
    else if (c === '\r') { /* skip */ }
    else field += c;
  }
  if (field !== '' || cur.length > 0) { cur.push(field); rows.push(cur); }
  return rows.filter((r) => r.length > 1 || (r.length === 1 && r[0] !== ''));
}

// 1. REVIEW_INDEX.md exists and covers the CSV rows.
const indexPath = path.join(REVIEW, 'REVIEW_INDEX.md');
check('REVIEW_INDEX.md exists', fs.existsSync(indexPath));
const indexText = fs.existsSync(indexPath) ? fs.readFileSync(indexPath, 'utf8') : '';

// 2. All 8 packs exist.
for (let i = 1; i <= 8; i++) {
  const p = path.join(REVIEW, `REVIEW_PACK_0${i}.md`);
  check(`REVIEW_PACK_0${i}.md exists`, fs.existsSync(p));
}

// 3. Coverage CSV: every row's SHA matches current bytes.
const csvPath = path.join(REVIEW, 'REVIEW_COVERAGE.csv');
check('REVIEW_COVERAGE.csv exists', fs.existsSync(csvPath));
let csvRows = [];
if (fs.existsSync(csvPath)) {
  const parsed = parseCsv(fs.readFileSync(csvPath, 'utf8'));
  const header = parsed[0] || [];
  check('REVIEW_COVERAGE.csv header', header.join(',') === 'expected file,review pack,hash,read status,reviewer result,missing evidence', header.join(','));
  csvRows = parsed.slice(1);
  check('REVIEW_COVERAGE.csv has rows', csvRows.length > 0, `${csvRows.length} rows`);
  let mismatches = 0;
  let missing = 0;
  for (const row of csvRows) {
    const [rel, , hash] = row;
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) { missing++; console.log(`  MISSING FILE: ${rel}`); continue; }
    if (sha256Hex(fs.readFileSync(abs)) !== hash) { mismatches++; console.log(`  SHA MISMATCH: ${rel}`); }
    if (!indexText.includes(rel)) { console.log(`  NOT IN INDEX: ${rel}`); mismatches++; }
  }
  check('all coverage SHAs match current files', mismatches === 0 && missing === 0, mismatches ? `${mismatches} mismatch(es)` : missing ? `${missing} missing file(s)` : `${csvRows.length} rows verified`);
}

// 4. REVIEW_REPORT_R1.md: required sections + counts.
const reportPath = path.join(EVID, 'REVIEW_REPORT_R1.md');
check('REVIEW_REPORT_R1.md exists', fs.existsSync(reportPath));
if (fs.existsSync(reportPath)) {
  const rep = fs.readFileSync(reportPath, 'utf8');
  check('report has P0/P1/P2 counts', /P0\s*[：:]\s*\d+/.test(rep) && /P1\s*[：:]\s*\d+/.test(rep) && /P2\s*[：:]\s*\d+/.test(rep));
  check('report has findings section', /## .*Findings/.test(rep));
  check('report has evidence section', rep.includes('SHA-256') && rep.includes('复现') || rep.includes('reproduc'));
  const p0 = rep.match(/P0\s*[：:]\s*(\d+)/);
  check('no open P0 findings', !p0 || Number(p0[1]) === 0, p0 ? `P0=${p0[1]}` : 'no P0 line');
}

// 5. TASK_HANDOFF.md with TASK_RESULT.
const handoffPath = path.join(EVID, 'TASK_HANDOFF.md');
check('TASK_HANDOFF.md exists', fs.existsSync(handoffPath));
if (fs.existsSync(handoffPath)) {
  const h = fs.readFileSync(handoffPath, 'utf8');
  check('handoff has TASK_RESULT', /TASK_RESULT:\s*(DONE|FAILED|BLOCKED)/.test(h));
}

if (failures > 0) {
  console.error(`\nverify:review-pack: FAILED (${failures} check(s))`);
  process.exit(1);
}
console.log('\nverify:review-pack: ALL CHECKS PASSED');
