# P015 Fixture Matrix (T003)

9 pairs of synthetic MV3 extensions, each pair sharing one extension identity
(one key.pem, versions 1.0.0 → 2.0.0). Expected results follow
IMPLEMENTATION_PLAN.md §8.2 / PROJECT_BOOK.md §11 /
RESULT_CLASSIFICATION.md §4 (priority R1 INCOMPLETE → R2 CANARY_EGRESS →
R3 OPT_OUT_RESET → R4 OUTBOUND_WHILE_OPTED_OUT → R5 PASS_SCENARIO →
R6 NO_EGRESS_OBSERVED).

| Fixture | Behaviour | Expected | Rule | Update available | Consent before → after | Extension ID |
|---|---|---|---|---|---|---|
| F01 | Retain opt-out, local fetch only | PASS_SCENARIO | R5 | yes | OPTED_OUT → OPTED_OUT | `bgagpfnelfccpjcpjemdbcojffcddjlb` |
| F02 | Opt-out reset to opted-in on update | OPT_OUT_RESET | R3 | yes | OPTED_OUT → OPTED_IN | `npcdaihljnaapehimpmcacgigficnnfe` |
| F03 | Raw canary egress | CANARY_EGRESS | R2 | yes | OPTED_OUT → OPTED_OUT | `kimcpaciomicpkmeaejpkkmklmmjlhni` |
| F04 | URL-encoded canary egress | CANARY_EGRESS | R2 | yes | OPTED_OUT → OPTED_OUT | `majmjejabfphjfdibdbikogcpjdmcbio` |
| F05 | Base64 canary egress | CANARY_EGRESS | R2 | yes | OPTED_OUT → OPTED_OUT | `jbokacdmoflbmonkaommnnmbecpkhhmo` |
| F06 | Other outbound request while opted out | OUTBOUND_WHILE_OPTED_OUT | R4 | yes | OPTED_OUT → OPTED_OUT | `dfcencinedlflfiageklnaceidcebnic` |
| F07 | Consent key removed on update (UNKNOWN) | INCOMPLETE | R1 | yes | OPTED_OUT → UNKNOWN | `epjfdjbhlhpkondbkdajgkdacbnbamea` |
| F08 | No real update event (feed serves V1 only) | INCOMPLETE | R1 | no | OPTED_OUT → OPTED_OUT | `mbpafhaekelcapalglgedepgekgehipe` |
| F09 | Raw canary egress to a Chrome-internal host (host-rule escape) | CANARY_EGRESS | R2 | yes | OPTED_OUT → OPTED_OUT | `ncgjiopdgcfiajollmjblpmkjgmdemnh` |

## Notes

- **Freeze:** the expected report for every fixture is frozen in
  `F0x/expected.json` (see `generate-expected.cjs`) before any evaluator
  exists (T009). The CRX files are frozen artifacts; never repack them
  silently — a repack changes the CRX SHA (see `build-fixtures.cjs`).
- **F01 vs F06:** F01's V2 service worker fetches only the local mock page
  (E8: at least one V2-phase event, no sink event) → PASS_SCENARIO. F06's
  V2 service worker sends a canary-free external beacon (E7: sink event,
  E6 false) → OUTBOUND_WHILE_OPTED_OUT.
- **F07 vs F08:** both are INCOMPLETE by R1, for different missing evidence:
  F07 has a real update event but consentAfter is UNKNOWN (key removed);
  F08 has no real update event at all (feed serves V1 only).
- **F09 (T013):** F03's raw-canary egress, but to a Chrome-internal host
  (`clients2.google.com`). The old host-rule-only converter would have
  excluded it as Chrome background traffic and missed the egress; with
  CDP attribution the request is positively identified as
  extension-initiated and kept → CANARY_EGRESS (R2). F09's expected
  report was frozen by T013 (P015-T013), not T003 — see
  `F09/expected.json` (`frozenBy: P015-T013`).
- **T005 runner contract (from MUSE_VERIFY.md):** the runner must clean the
  profile directory before every run (a stale V2 install blocks the V1
  install event), must honour `fixture.json` `update.available=false`
  by keeping the feed in install phase, and must record a V2-phase
  network event even when the request stays local (E8) — otherwise F01
  would fall through to NO_EGRESS_OBSERVED instead of PASS_SCENARIO.
- **Observer note (THREAT_MODEL T-05):** the fixtures are not instrumented
  by an observer — the V1/V2 packages are the originals, so in every
  frozen expected report `v1InstrumentedSha256 == v1OriginalSha256` and
  `v2InstrumentedSha256 == v2OriginalSha256`, and
  `updateEvent.observerInstrumented == true` (the event is observed
  through the fixture's own service-worker event log, not a modified
  package).
- **Live verification:** `npm run test:fixtures` replays every fixture in
  real Chrome (fresh temp profile per fixture, unshare -rn network
  namespace) and asserts the observed update event, consent transition
  and egress evidence match the frozen expected report. Results are in
  `07_evidence/t003/live/`.
