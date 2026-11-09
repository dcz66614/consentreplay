# P015-T005 `03_runner/` — profile / update runner / observer

## What this is

The productized S0 replay path: import a V1/V2 pair, serve a local
update feed, install V1 in a fresh temp profile, trigger a real Chrome
update, restart the same profile, observe the real `onInstalled`
`reason="update"` event, trigger the mock AI page, record network
events, prove network isolation, and write a run report.

## Layout

| Path | Contents |
|---|---|
| `src/chromium/chrome-launcher.cjs` | Direct Chrome launch (`--headless=new`) + `connectOverCDP`, stop/restart, SW access, storage helpers, teardown-socket guard, netns helper |
| `src/chromium/chromium-replay-runner.cjs` | `runReplay(scenario)` — the orchestrator; `convertNetworkEvents` (sink + server logs → schema-shaped NetworkEvents); P0 guard |
| `src/chromium/test-runner.cjs` | Unit tests, no Chrome (`npm run test:runner`) |
| `src/chromium/test-integration.cjs` | Real-Chrome integration (`npm run test:integration -- update`) |
| `src/chromium/verify-update-event.cjs` | CLI: `npm run verify:update-event -- --repeat=3` |
| `src/update/local-update-server-adapter.cjs` | Feed materialization (CRX copy / directory pack) + wrapper around the frozen S0 server |
| `src/observer/update-event-observer.cjs` | `observeUpdateEvent` / `findInstallEvent` / `findMirrorEvent` |

`02_orchestrator/src/profiles/` holds `TempProfileManager` (one fresh
profile per run; see its README).

## Proven facts reused from S0 (do not re-invent)

- Playwright's default launch cannot install extensions
  (`--disable-extensions`, old headless) → direct Chrome launch +
  `connectOverCDP`.
- Chrome does NOT activate a staged update while running (120s+ idle,
  re-checks don't help) → the update activates on a **same-profile
  browser restart**. This is Chrome's standard update lifecycle, not a
  reload / file replacement / mock.
- `--disable-background-networking` was **probed and rejected** in T005:
  it breaks the External Extensions install (no install event in 25s).
  The S0 launch args are kept exactly; Chrome-internal background
  traffic is handled by attribution instead (below).

## Defects fixed here (MUSE_VERIFY.md)

1. **Profile hygiene (defect #1):** every run gets a brand-new
   `mkdtemp` profile, removed in `finally`. Acceptance proves it with
   "second invocation still 3/3 PASS" — run
   `npm run verify:update-event -- --repeat=3` twice back to back.
2. **Teardown socket errors (defect #2):** the frozen s0 sink proxy's
   raw CONNECT socket has no `'error'` listener; a Chrome SIGTERM
   mid-CONNECT raises uncaught ECONNRESET. The runner installs the
   same process-level guard T003-FIX-01 used (swallow only
   ECONNRESET/EPIPE/ECONNABORTED/ENOTCONN, log + record in the report).
   It cannot manufacture a PASS: verdicts are evidence-based.
3. **Exit codes (defect #3):** all T005 scripts exit non-zero on a FAIL
   verdict. `0 = PASS, 1 = FAIL verdict, 2 = usage error.`

## Chrome-internal traffic attribution

Chrome itself requests Google infrastructure hosts (component update,
variations, safe-browsing) through the sink proxy. Those are **not**
the extension's egress. They are excluded from `networkEvents` by the
documented `CHROME_INTERNAL_HOSTS` rule
(`clients2.google.com`, `redirector.gvt1.com`,
`update.googleapis.com`, `www.google.com` — all observed in S0/T003
evidence and T005 probes), but they stay in the complete raw sink log
(`s0-egress.log`) and are counted in
`chromeInternalRequestsExcluded`, so the exclusion is auditable, never
silent. Limitation: an extension egressing to a Google infrastructure
host would be misattributed; T007's sink should close this with CDP
initiator attribution.

## Boundaries (other tasks own these)

- **ConsentProbe (T006):** the runner only sets/reads
  `chrome.storage.local` through the SW context as scenario
  scaffolding. Consent semantics belong to T006.
- **EgressSink (T007):** the runner reuses the frozen S0 server's sink
  proxy read-only. T007 productizes the sink.
- **MockAIPage/Canary (T008):** the runner reuses the S0 server's
  `mock-ai.html` (which embeds the run canary) as the trigger.
- **Evaluator (T009):** the runner reports observations only. Its
  verdict is `replayStatus: COMPLETE | INCOMPLETE`, never a result
  class.

## Running

```bash
npm run test:runner                  # unit tests, no Chrome
npm run test:profiles                # profile lifecycle unit tests
npm run test:integration -- update   # real Chrome: F01 + F08 replays
npm run verify:update-event -- --repeat=3            # F01, 3 real updates
npm run verify:update-event -- --fixture=F08 --repeat=2  # designed no-update branch
```

All Chrome runs re-exec under `unshare -rn` (loopback-only netns) if
not already isolated. Runs are sequential (ports 8901/8902/9222 are
fixed by the wrapped S0 server).
