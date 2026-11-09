# P015-T009 oracle tests

Independent classification checks (S3). The oracle
(`oracle.cjs`) is written directly from
`RESULT_CLASSIFICATION.md` §4 and imports neither the product
evaluator nor the shared decision procedure — agreement between the
oracle and the evaluator is only meaningful if the two code paths
are independent.

## Scripts

- `npm run test:golden` (`test-golden.cjs`) — evaluator vs the 8
  frozen golden expected reports: result, cited rule, decision
  inputs (E1–E8), schema validity, findings/limitations sentences.
  Writes `golden-comparison.json` to `07_evidence/t009/`.
- `npm run test:oracle` (`test-oracle.cjs`) — oracle vs the 8
  goldens, the T002 boundary matrix B-01…B-18, and the
  1152-combination exhaustive space (oracle vs the shared decision
  procedure + §3 invariants), plus targeted P0 and T5 checks.
  Writes `oracle-output.json` to `07_evidence/t009/`.
- `npm run verify:classification` (`verify-classification.cjs`) —
  the full three-way cross-check: evaluator vs oracle vs frozen
  expected per fixture, evaluator vs oracle over the boundary matrix
  and over all 1152 combinations, §3 invariants over the
  evaluator's outputs, and schema validity of all 1152
  evaluator-produced reports. Writes `verify-classification.json`
  and `classification-conflicts.log` to `07_evidence/t009/`
  (the conflict log records "0 conflicts" when there are none).

`evidence-builder.cjs` is a test-only helper: it strips
result/findings/limitations from a golden report to recover the
evidence, and builds minimal evidence objects that faithfully
encode the nine E-inputs for the exhaustive check (same encoding
as T002's `buildReport`).

## Comparison rule

Comparisons are on decision inputs + result, NOT on volatile
fields (`runId`, `createdAt`, `updateEvent.observedAt`,
`networkEvents[].eventId`, `networkEvents[].timestamp`) — the
oracle must ignore those when comparing a real run against a
golden (`freeze.volatileFields` in each expected.json). A real run
may also legitimately contain more network events than the golden's
minimal set, as long as the decision-procedure inputs agree.
