# P015-T005 `02_orchestrator/src/profiles/` — TempProfileManager

## What this is

One fresh Chrome profile per replay run. `createRunProfile()` makes a
brand-new `mkdtemp` directory; `removeProfile()` deletes it in `finally`.
Nothing here launches Chrome or touches the network.

## Why fresh-every-run (MUSE_VERIFY.md defect #1)

S0's `run.cjs` only did `mkdirSync(profileDir, {recursive:true})` and
never deleted the profile. A rerun then launched Chrome with V2 already
installed, the feed offered V1, Chrome refused to downgrade, and the run
failed 0/3 waiting for a V1 install event that could never arrive.

The fix is structural, not a retry: a profile directory is **never
reused across runs**. Each run gets its own directory, and the runner
removes it when the run ends (success or failure). The acceptance suite
proves this with "second invocation still 3/3 PASS"
(`npm run verify:update-event -- --repeat=3`, run twice back to back).

## "Same profile" means what?

Within ONE run, both Chrome launches — the V1 install launch and the
restart that activates the staged V2 — use the **identical**
`profileDir`. That is the S0 gate's "same persistent profile". The run
report records the `profileDir` of each launch plus one `profileId`
(random per run) so the identity is auditable.

## What this module does NOT do

- No browser launch (see `03_runner/src/chromium/chrome-launcher.cjs`).
- No consent read/write (T006 `ConsentProbe` owns that;
  `02_orchestrator/src/probes/`). The runner only reads storage through
  the extension service-worker context as scenario scaffolding, and that
  helper lives in the runner, not here.
- No network, no child processes.

## Files

| File | Contents |
|---|---|
| `temp-profile-manager.cjs` | `createRunProfile`, `writeExternalExtensionConfig`, `profileHasVersion`, `removeProfile`, `verifyProfileRemoved` |
| `index.cjs` | Public API |
| `test-profiles.cjs` | Unit tests (`npm run test:profiles`) |
