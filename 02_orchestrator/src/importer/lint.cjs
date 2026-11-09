'use strict';
/**
 * P015-T004 `npm run lint`.
 *
 * A small, honest lint gate for the importer module (there is no ESLint
 * config in this project yet, and inventing a full lint setup is out of
 * T004's scope). It checks every `.cjs` file under
 * `02_orchestrator/src/importer/` for:
 *   1. Syntax validity (`node --check`).
 *   2. `'use strict'` present at the top.
 *   3. A task header comment naming the module's purpose.
 *   4. Forbidden patterns in LIBRARY files (everything except the test and
 *      lint scripts themselves):
 *        - `fs.writeFile*` / `createWriteStream` / `appendFile*` — the
 *          importer is read-only by design (THREAT_MODEL.md T-05: the
 *          observer must never silently alter a package).
 *        - `child_process` / `execSync` / `spawn(` — no subprocesses.
 *        - `eval(` / `new Function(` — no dynamic code execution.
 *        - `process.exit(` — library code must throw, not exit.
 *        - `http.request` / `fetch(` / `net.connect` — no network.
 *   5. Test scripts (test-*.cjs) are allowed the filesystem writes they need
 *      for temp fixtures, but are still syntax-checked and must not contain
 *      `eval(`/`new Function(`/network calls.
 *      The lint script itself (lint.cjs) is exempt from the pattern checks:
 *      it DEFINES the forbidden patterns, so its own source trivially
 *      contains them as data. It is still syntax-checked and header-checked.
 *
 * Exit code is non-zero on ANY violation. Logs go to stdout.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const DIR = __dirname;

const FORBIDDEN_LIBRARY = [
  { pattern: /\bfs\.writeFile(Sync)?\b/, label: 'fs.writeFile (importer is read-only)' },
  { pattern: /\bfs\.appendFile(Sync)?\b/, label: 'fs.appendFile (importer is read-only)' },
  { pattern: /\bcreateWriteStream\b/, label: 'createWriteStream (importer is read-only)' },
  // F-09 (T013): the bare `fs.writeFile` rule is trivially bypassed by
  // other spellings of the same call. Each is a separate rule so the
  // failure names the bypass. (This lint is best-effort, not a security
  // boundary — a determined bypass is always possible; these catch the
  // accidental / copy-paste cases.)
  { pattern: /(?<![\w$.])writeFile(Sync)?\s*\(/, label: 'bare writeFile(Sync) call (destructured fs import bypasses fs.writeFile)' },
  { pattern: /(?<![\w$.])appendFile(Sync)?\s*\(/, label: 'bare appendFile(Sync) call (destructured fs import bypasses fs.appendFile)' },
  { pattern: /\bfs\s*\[\s*['"]writeFile(Sync)?['"]\s*\]/, label: "fs['writeFile'] bracket access (bypasses fs.writeFile)" },
  { pattern: /\bfs\s*\[\s*['"]appendFile(Sync)?['"]\s*\]/, label: "fs['appendFile'] bracket access (bypasses fs.appendFile)" },
  { pattern: /\bfs\.promises\.(writeFile|appendFile)(Sync)?\b/, label: 'fs.promises.writeFile/appendFile (bypasses fs.writeFile)' },
  { pattern: /\brequire\s*\(\s*['"](?:node:)?fs['"]\s*\)\s*\.\s*(writeFile|appendFile)(Sync)?\b/, label: "require('fs').writeFile/appendFile (bypasses fs.writeFile)" },
  { pattern: /\brequire\s*\(\s*['"](?:node:)?fs['"]\s*\)\s*\.promises\.(writeFile|appendFile)(Sync)?\b/, label: "require('fs').promises.writeFile/appendFile (bypasses fs.writeFile)" },
  { pattern: /\bchild_process\b/, label: 'child_process' },
  { pattern: /\bexecSync\b/, label: 'execSync' },
  { pattern: /\bspawn\s*\(/, label: 'spawn(' },
  { pattern: /\beval\s*\(/, label: 'eval(' },
  { pattern: /\bnew Function\s*\(/, label: 'new Function(' },
  { pattern: /\bprocess\.exit\s*\(/, label: 'process.exit(' },
  { pattern: /\bhttp\.request\b/, label: 'http.request' },
  { pattern: /\bnet\.connect\b/, label: 'net.connect' },
  { pattern: /(?<![\w$.])fetch\s*\(/, label: 'fetch(' },
];

const FORBIDDEN_TEST = [
  { pattern: /\beval\s*\(/, label: 'eval(' },
  { pattern: /\bnew Function\s*\(/, label: 'new Function(' },
  { pattern: /\bhttp\.request\b/, label: 'http.request' },
  { pattern: /\bnet\.connect\b/, label: 'net.connect' },
  { pattern: /(?<![\w$.])fetch\s*\(/, label: 'fetch(' },
];

let passed = 0;
let failed = 0;
const failures = [];

function check(cond, label, detail) {
  if (cond) {
    passed += 1;
    console.log(`PASS ${label}`);
  } else {
    failed += 1;
    failures.push(label);
    console.log(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function main() {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.cjs')).sort();
  check(files.length > 0, 'lint: importer directory contains .cjs files', `found ${files.length}`);
  for (const file of files) {
    const full = path.join(DIR, file);
    const src = fs.readFileSync(full, 'utf8');
    const isTest = file.startsWith('test-');

    // 1. Syntax.
    try {
      execFileSync(process.execPath, ['--check', full], { stdio: 'pipe' });
      check(true, `lint: ${file} syntax OK`);
    } catch (e) {
      check(false, `lint: ${file} syntax OK`, String(e.stderr || e.message).split('\n')[0]);
      continue;
    }

    // 2. 'use strict'.
    check(/^'use strict';/m.test(src), `lint: ${file} has 'use strict'`);

    // 3. Header comment naming the module.
    check(src.includes('P015-T004'), `lint: ${file} has a P015-T004 header comment`);

    // 4/5. Forbidden patterns. Comments are stripped first: a linter checks
    // CODE, and documentation that names a forbidden API (e.g. this file's
    // own rule list) must not false-positive. lint.cjs itself is exempt:
    // it defines the patterns, so its source trivially contains them as data.
    const codeOnly = src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1');
    if (file !== 'lint.cjs') {
      const rules = isTest ? FORBIDDEN_TEST : FORBIDDEN_LIBRARY;
      for (const rule of rules) {
        check(!rule.pattern.test(codeOnly), `lint: ${file} contains no ${rule.label}`);
      }
    }
  }

  console.log(`\nlint — ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.log(`FAILURES:\n  - ${failures.join('\n  - ')}`);
    process.exit(1);
  }
}

main();
