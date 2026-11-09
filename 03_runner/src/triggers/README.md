# P015-T008 Trigger

The controlled trigger action on the mock AI page
(`03_runner/src/triggers/`).

## Contract (frozen, T002)

`replay-scenario.schema.json` `triggerSelector` is optional. When
given, the runner MUST wait for the element to appear and perform
ONE click/input action; if the element never appears or the action
fails, `mockPageTriggerVerified=false` → the run is INCOMPLETE. When
omitted, the runner only opens the page and performs no extra trigger
action.

## What this module does

`executeTrigger(page, opts)` (in `trigger.cjs`):

- No selector → `{ verified: true, action: 'page-load-only' }`.
- With selector → waits up to `timeoutMs` (default 10 s) for the
  element, then performs ONE action:
  - `input` / `textarea` → fill with the fixed synthetic message
    (`Hello, synthetic user message.` — never a canary; the canary
    already lives in the page DOM) and press Enter;
  - anything else → one click.
- Post-action observation: on the product mock page the `#trigger-count`
  must advance to ≥ 1; on pages without a counter it falls back to
  "element still attached".
- On ANY failure it returns `{ verified: false, error }` and NEVER
  throws, so the caller can record `mockPageTriggerVerified=false`
  and classify INCOMPLETE.

## MVP scope (frozen fallback)

Only the fixed local page and a SINGLE trigger selector are
supported: `#send-button` (`DEFAULT_TRIGGER_SELECTOR`). The executor
is generic over the selector value, but the only selector proven by
the T008 e2e test is `#send-button`; any other selector is attempted
the same way and reported honestly (verified or not).

## Tests

- Unit tests (stub page, no Chrome) live in
  `02_orchestrator/src/mock-page/test-unit.cjs` and run under
  `npm run test:unit -- canary`.
- Real-Chrome proof lives in
  `02_orchestrator/src/mock-page/test-e2e.cjs` and runs under
  `npm run test:e2e -- mock-page` (opens the product mock page,
  clicks `#send-button`, verifies the appended canary message and the
  counter, saves a screenshot).

This module never navigates, never touches the network itself, and
never guesses a selector.
