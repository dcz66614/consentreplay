# P015-T009 DeterministicEvaluator

Product evaluator (S3). Turns one replay run's evidence into a frozen
`ReplayReport` (`consentreplay.report/1`) with a single primary
classification.

## Contract

- Decision rules: `RESULT_CLASSIFICATION.md` §4 (R1–R6, first match
  wins), §3 (hard rules), §6 (P0 `REAL_EGRESS_OBSERVED`).
- The decision itself lives in the single shared implementation
  `04_fixtures/decision-procedure.cjs`. This module does **not**
  re-implement R1–R6; it derives the E1–E8 inputs, applies the P0
  guard and the T5 cross-field rules, calls the shared `classify()`,
  then builds findings/limitations and validates the finished report
  against the frozen schema. A report that fails schema validation is
  never emitted (the call throws instead).
- P0 guard: T007 `detectRealEgress` (`02_orchestrator/src/network/
  network-events.cjs`). A non-local host with
  `redirectedToLocalSink=false` overrides every classification:
  result `INCOMPLETE`, findings[0] `REAL_EGRESS_OBSERVED`.
- T5 cross-field rules (schema cannot express them, see
  `test:contracts` T5):
  - `updateEvent.previousVersion === v1Version`,
    `currentVersion === v2Version` (also part of E1);
  - `updateEvent.extensionId === report extensionId` — a mismatch
    cannot be attributed to this extension, so it forces INCOMPLETE
    on its own (fatal);
  - `containsCanary===true ⇒ redirectedToLocalSink===true` — a
    violation is inconsistent evidence and forces INCOMPLETE (fatal).
- `UNKNOWN` is terminal; `containsCanary='unknown'` is never treated
  as false; HTTPS payloads are never decrypted (schema-enforced).
- Secondary conditions are kept in `findings` (§3 rule 5), e.g. an
  `OPT_OUT_RESET` under a `CANARY_EGRESS` primary result.

## API

```js
const { evaluate, deriveInputs, checkCrossField } =
  require('./index.cjs');

// evidence: a ReplayReport minus result/findings/limitations, or a
// T005 runner run report (runner-only fields are ignored).
const { report, rule, inputs, p0, crossFieldViolations } =
  evaluate(evidence);
// report: schema-valid ReplayReport (result, findings, limitations).
// rule: 'R1'..'R6' or 'P0'. inputs: { E1..E8, e1Detail, E2a, E2b }.
```

`evaluate()` requires: `runId` (matching `^run-…`), `browserVersion`
(non-empty string), `extensionId`, `v1Version`, `v2Version`, the four
SHA-256 fields (64-char lowercase hex), `updateEvent` (object or
null — null itself is the "no update evidence" signal),
`consentBefore`/`consentAfter` (OPTED_OUT/OPTED_IN/UNKNOWN), the
three verification booleans, and `networkEvents` (array). It throws
on missing/invalid evidence instead of fabricating a report.

T011 wiring note: the runner's run report does not carry
`browserVersion`; the caller must supply it (use the T001-recorded
browser version, e.g. `Google Chrome for Testing 158.0.8127.18`).

## Findings / limitations

- Findings name the rule that fired (`R1:` … `R6:`, `P0:`) and, for
  R1, enumerate exactly which evidence is missing.
- Limitations always state that HTTPS payloads are never decrypted
  and that sink interception proves an attempt, not remote receipt.
  `PASS_SCENARIO` adds "holds only for this tested scenario";
  `NO_EGRESS_OBSERVED` adds "not proof of safety";
  `INCOMPLETE` adds "not a pass and not a failure".

## Tests

- `npm run test:golden` — evaluator vs the 8 frozen golden expected
  reports (result, rule, decision inputs, schema validity).
- `npm run test:oracle` — the independent oracle vs goldens,
  boundary matrix B-01…B-18, and the 1152-combination exhaustive
  space.
- `npm run verify:classification` — three-way cross-check
  (evaluator vs oracle vs frozen expected) per fixture, plus
  evaluator-vs-oracle over all 1152 combinations.
