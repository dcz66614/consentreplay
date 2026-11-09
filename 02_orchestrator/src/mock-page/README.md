# P015-T008 Mock AI Page + Canary

Product version of the S0 mock AI chat page and the run canary
(`02_orchestrator/src/mock-page/`).

## What this is

- **`CanaryGenerator`** (`canary-generator.cjs`) — one unique,
  unpredictable synthetic canary per run: `CRP_CANARY_<16 hex>+<16 hex>`
  (128 bits from `node:crypto`), matching the frozen schema pattern
  `^CRP_CANARY_[A-Za-z0-9+/_-]+$`. Each instance keeps a registry of
  what it issued and never re-issues a value. Also provides the three
  encodings the sink checks (`canaryEncodings`: raw / URL / Base64).
- **`MockAIPageServer`** (`mock-ai-page-server.cjs`) — product server
  for the synthetic AI chat page. Binds **127.0.0.1 only** (any other
  host throws — THREAT_MODEL.md T-08), ephemeral port by default,
  `GET /mock-ai.html` (template `mock-ai-page.html` with the current
  canary injected, `Cache-Control: no-store`), `GET /health`, 404 for
  everything else. Every request is recorded in `requestLog` (the
  evidence the runner uses to prove the page loaded).
- **`mock-ai-page.html`** — the page template. Fully self-contained:
  no external scripts, stylesheets, fonts, images or links
  (unit-tested). Same DOM ids/classes as the S0 page (`#chat`,
  `.msg.user` / `.msg.ai`, `#canary`) so fixture content scripts keep
  working, plus `#chat-input`, `#send-button` and `#trigger-count`.
  The single supported trigger is `#send-button`: clicking it appends
  a new user message carrying the canary and increments the counter.

## What it replaces

The S0 harness served `/mock-ai.html` from the frozen `s0/server.cjs`
control server (:8901). That file is frozen evidence and is never
modified. This module is the product replacement. The T005 runner
still reuses the S0 route today; wiring the runner to this server is
a later integration task (T011) — this task does not modify the
runner (`03_runner/src/chromium/` is out of scope for T008).

Integration surface for that later task: `MockAIPageServer` exposes
the same things the runner needs — `url` (mock page URL),
`requestLog` (local GET evidence), `setCanary(canary)`,
`healthUrl` — and `CanaryGenerator` exposes the same canary shape
the runner's `randomCanary('CRP_CANARY')` produces.

## Usage

```js
const { CanaryGenerator, MockAIPageServer } = require('./index.cjs');

const canary = new CanaryGenerator().generate(); // CRP_CANARY_<random>
const server = new MockAIPageServer({ canary });
await server.listen();                           // 127.0.0.1, ephemeral port
console.log(server.url);                         // http://127.0.0.1:<port>/mock-ai.html
// ... run the replay, then:
await server.close();
```

## Tests

```bash
npm run test:unit -- canary    # 22 checks, no Chrome (canary + server + trigger stubs)
npm run test:e2e -- mock-page  # 17 checks, real Chromium (page + canary + trigger + screenshot)
```

The e2e test uses the T005 chrome-launcher read-only (direct Chrome
`--headless=new` + connectOverCDP), CDP port 9223 and a dead proxy
port 8932 (the mock page is 127.0.0.1, which is proxy-bypassed; any
non-loopback fetch fails fast instead of leaking). Evidence (PNG
screenshot + JSON record) lands in `07_evidence/t008/e2e/`.

## Frozen rules this module obeys

- One canary group per run, never reused (PROJECT_BOOK §9.4, ADR-001 D-3).
- Mock page is a local address only (THREAT_MODEL.md T-08; the
  replay-scenario schema regex enforces it on the scenario side).
- No real AI service, no real account, no real conversation
  (PROJECT_BOOK §3.2, §16).
- Fixed local page + single trigger selector (T008 MVP fallback).
- HTTPS is never decrypted and no payload is ever inspected here —
  the sink (T007) owns detection; this module only puts the canary in
  the page DOM.
