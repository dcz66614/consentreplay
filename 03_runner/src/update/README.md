# P015-T005 `03_runner/src/update/` — LocalUpdateServerAdapter

## What this is

Materializes the two imported packages into a feed directory shaped
exactly like an s0/T003 fixture dir (`fixture.json` + `v1.crx` +
`v2.crx`) and wraps the **frozen S0 server** (`s0/server.cjs`,
read-only require, never modified) to serve the phase-aware update
feed, the mock/wake pages, the `/event` observer sink and the `:8902`
egress sink proxy.

## Materialization rules (THREAT_MODEL.md T-05)

- **CRX input:** bytes copied byte-identically. Instrumented SHA ==
  original SHA. Never repackaged.
- **Directory input:** files written to a temp dir and packed with
  Chrome's own packer (`--pack-extension`, **no** `--headless` —
  headless breaks packing). Packing needs the package's `key.pem`
  (passed via `--pack-extension-key`) so the packed CRX keeps the same
  extension ID. The packed CRX is verified: its header public key must
  derive the expected extension ID, otherwise the run is INCOMPLETE.
  A directory **without** `key.pem` is refused — packing with a fresh
  key would silently change the extension identity.
- **ZIP input:** refused for the update feed (a ZIP is not installable).

The instrumented SHA (SHA of the exact bytes installed) is always
recorded separately from the original SHA. For CRX inputs they are
equal; for packed directories they differ by construction, and the
difference is written into the run findings.

## Ports

Fixed at **8901** (control/update) / **8902** (sink proxy) because the
wrapped s0 server hardcodes them (including inside `update.xml` and the
mock page URLs). Runs must be sequential; the adapter throws if asked
for other ports.

## Files

| File | Contents |
|---|---|
| `local-update-server-adapter.cjs` | `materializeFeedDir`, `materializePackage`, `packExtension`, `createAdapter` |
| `index.cjs` | Public API |
