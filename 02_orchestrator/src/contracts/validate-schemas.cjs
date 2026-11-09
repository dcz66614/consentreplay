'use strict';
/**
 * P015-T002 `npm run validate:schemas`.
 * Gate: every frozen JSON Schema must compile under Ajv strict mode, every
 * valid fixture must validate, and every invalid fixture must fail with an
 * error whose keyword matches the expected one (proving the rule that rejects
 * it is the rule we think it is, not an accidental failure elsewhere).
 * Exit code is non-zero on ANY failure. Logs go to stdout (captured by the
 * handoff TEST_LOGS).
 */
const { loadSchemas, readFixtures } = require('./load-schemas.cjs');

const CASES = [
  { schema: 'consent-probe.schema.json', valid: 'consent-probe.valid.json', invalid: 'consent-probe.invalid.json' },
  { schema: 'replay-scenario.schema.json', valid: 'replay-scenario.valid.json', invalid: 'replay-scenario.invalid.json' },
  { schema: 'network-event.schema.json', valid: 'network-event.valid.json', invalid: 'network-event.invalid.json' },
  { schema: 'replay-report.schema.json', valid: 'replay-report.valid.json', invalid: 'replay-report.invalid.json' },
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
  const { validators } = loadSchemas();
  console.log('schemas compiled (Ajv 2020, strict mode, ajv-formats): 4/4');

  for (const c of CASES) {
    const validate = validators[c.schema];

    const validCases = readFixtures(c.valid);
    for (const item of validCases) {
      const instance = item.instance !== undefined ? item.instance : item;
      const ok = validate(instance);
      check(
        ok === true,
        `${c.schema} valid :: ${item.description || item.name || JSON.stringify(instance).slice(0, 60)}`,
        ok ? '' : JSON.stringify(validate.errors, null, 2).slice(0, 800),
      );
    }

    const invalidCases = readFixtures(c.invalid);
    for (const item of invalidCases) {
      const ok = validate(item.instance);
      const keywords = ok ? [] : (validate.errors || []).map((e) => e.keyword);
      check(
        ok === false && keywords.includes(item.expectedKeyword),
        `${c.schema} invalid :: ${item.name} (expect keyword '${item.expectedKeyword}')`,
        ok === true
          ? 'instance unexpectedly VALID'
          : `keywords seen: [${keywords.join(', ')}]`,
      );
    }
  }

  console.log(`\nvalidate:schemas — ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.log(`failures: ${failures.join(' | ')}`);
    process.exitCode = 1;
  }
}

main();
