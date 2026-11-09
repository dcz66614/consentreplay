# P015-T005 `03_runner/src/observer/` — UpdateEventObserver

## What this is

Collects and validates `onInstalled` update events for one replay run.
It only **reads** events; it never modifies a package
(THREAT_MODEL.md T-05) and never classifies the replay result (that is
T009's evaluator).

## Scope — pre-instrumented packages only (ADR-003, T013)

The observer code lives INSIDE the tested extension: the extension's
own service worker posts the `onInstalled` events and mirrors them to
storage. The harness never injects observer code into a package
(THREAT_MODEL T-05 forbids it: "观察器污染被测行为" is a §10 P0
threat). Consequently this product tests **pre-instrumented packages
only**. A real, uninstrumented extension has no observer code, so no
update event ever arrives through this channel and the run ends
INCOMPLETE at step 4 (no V1 install event). That is a documented
product boundary, not a bug — see ADR-003
(`00_spec/ADR/ADR-003-pre-instrumented-only.md`) and the standing
limitation the evaluator adds to every report.

## Evidence channel

The extension's own service worker posts `onInstalled` events to the
local `/event` sink (the fixture SWs contain this observer code). The
SW also mirrors the last event into `chrome.storage.local` under a
fixture-specific key (`s0_last_event`, `consentreplay_last_event`, …)
so the harness can cross-check via CDP.

## What counts as a real update event (THREAT_MODEL.md T-06)

All of these must hold:

- `reason === 'update'`
- `previousVersion === V1.version` (exactly)
- `currentVersion === V2.version` (exactly)
- `observerInstrumented === true` (the event arrived through the
  observer channel)

`reason='install'` / `'chrome_update'` / a mock event / a fresh install
are all invalid as update evidence.

## Strictness rule

The sink POST is the primary evidence. If no sink event exists, the
update is **UNOBSERVED** (`updateEvent: null` → the report must end
`INCOMPLETE`) even if a storage mirror exists — the mirror is a
cross-check, not a replacement. The finding records whether a mirror
was present, so a lost POST stays visible instead of silent.

## Files

| File | Contents |
|---|---|
| `update-event-observer.cjs` | `findInstallEvent`, `observeUpdateEvent`, `findMirrorEvent` |
| `index.cjs` | Public API |
