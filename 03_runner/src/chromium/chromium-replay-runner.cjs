'use strict';
/**
 * P015-T005 ChromiumReplayRunner — productized S0 replay path.
 *
 * One replay = import V1/V2 (T004) -> verify pair -> materialize the
 * local update feed -> fresh temp profile -> launch Chrome directly
 * (S0-proven args) -> wait for the real V1 install event -> set
 * OPTED_OUT -> positive control -> real update check -> staged V2 ->
 * SAME-profile restart -> wait for the real onInstalled reason=update
 * event -> read consent back -> mock-page trigger -> collect network
 * events -> isolation proof -> run report.
 *
 * Wired product modules (T013, ADR-002 — this runner IS the live
 * integration point; the S2 modules below are no longer test-only):
 *  - ConsentProbe (T006, 02_orchestrator/src/probes/): the runner
 *    sets/reads chrome.storage.local through the service-worker context
 *    via the probe (createProbe + write + snapshot), so consent
 *    semantics (UNKNOWN handling, string/number optedOutValue) are the
 *    product's, not the old boolean-only scaffold helpers. The probe
 *    config is validated against the frozen consent-probe schema.
 *  - EgressSink (T007, 02_orchestrator/src/network/): the product
 *    EgressProxyAndSink IS Chrome's proxy (launchChrome opts.proxyPort,
 *    ephemeral port). The frozen S0 server's :8902 proxy sits idle;
 *    the S0 server still serves :8901 (control / update feed / mock
 *    page) because the fixture manifests hardcode that URL. The sink
 *    fixes the S0 teardown-socket defect at the root (every socket
 *    gets an 'error' listener at creation).
 *  - CDP attribution (T007): CdpInitiatorAttributor attaches from
 *    launch #1 with background discovery across the restart, and the
 *    runner waits explicitly for the V2 service-worker target after
 *    launch #2 (30s; timeout records a finding, does not hard-fail —
 *    ADR-002 D-4: attribution failure degrades to NO_EGRESS_OBSERVED,
 *    not INCOMPLETE — narrowed by ADR-004: only when no canary
 *    evidence was directly observed; a sink-captured canary still
 *    fires R2). Its records feed the converter's `attributions`.
 *  - Converter (T007): the runner's convertNetworkEvents is a thin
 *    delegating wrapper around toNetworkEvents (single shared
 *    implementation) — attribution-aware exclusion, json-escaped
 *    canary detection, initiator stamping on every event.
 *  - Isolation (T007): NetworkIsolationVerifier replaces the inline
 *    step-11 probe (its six checks + proof file); the report keeps
 *    `isolation.proxyUpstreamAttempts` for the full-chain gate.
 *  - Canary (T008): CanaryGenerator issues the run canary (128-bit,
 *    CRP_CANARY_<16hex>+<16hex>) and the positive-control canary; the
 *    old 64-bit randomCanary is deleted.
 *  - MockAIPage / trigger (T008): NOT wired (ADR-002 "明确不做") —
 *    the fixture manifests hardcode the S0 update URL and the S0 mock
 *    template has no #send-button, so the runner keeps reusing the S0
 *    mock page (page-load + 6s settle). The T008 server remains a
 *    product component for the UI-driven path.
 *  - Evaluator / classification (T009): the runner reports observations
 *    (updateEvent, consent values, networkEvents). It does NOT classify
 *    PASS/FAIL/INCOMPLETE results. Its own verdict is only
 *    replayStatus: COMPLETE (the replay executed and its observations
 *    are coherent) or INCOMPLETE (something could not be observed).
 *
 * Chrome-internal background traffic (MUSE_VERIFY / probe evidence):
 * Chrome itself issues requests to Google infrastructure hosts
 * (component update, variations, safe-browsing) that reach the sink
 * proxy. Those are NOT the extension's egress. They are excluded from
 * `networkEvents` by the converter's attribution-aware rule (T007):
 * a request is excluded as Chrome-internal ONLY when it has no CDP
 * attribution record AND no directly observed canary (FIX-FR1,
 * ADR-004: a sink record carrying a canary flag is direct egress
 * evidence and is never excluded); a positively identified
 * extension/page request is kept even when the host looks "internal". Excluded requests stay
 * in the complete raw sink log (sink-egress.log) and are
 * counted/listed in `chromeInternalRequestsExcluded`, so the exclusion
 * is auditable, never silent. Suppressing them at the source with
 * --disable-background-networking was PROBED and REJECTED: it breaks
 * the External Extensions install (no install event in 25s). The S0
 * launch args are therefore kept exactly.
 *
 * The old host-rule-only limitation (an extension egressing to a
 * Google infrastructure host would have been misattributed as
 * Chrome-internal) is closed by the CDP attribution above (T013,
 * ADR-002). The raw sink log always preserves the full evidence for
 * manual review.
 *
 * P0 rule (RESULT_CLASSIFICATION.md §6): any observed request to a
 * non-local host that was NOT intercepted by the local sink is real
 * egress -> the runner STOPs the run immediately, reports
 * replayStatus INCOMPLETE with finding REAL_EGRESS_OBSERVED, and keeps
 * the offending event as evidence. With the current setup (proxy +
 * loopback-only netns) this cannot happen for sink events (they are
 * intercepted by construction) nor for local server-log events (host is
 * always 127.0.0.1); the check is implemented as a guard and unit
 * tested with synthetic input.
 *
 * Exit codes: this library never calls process.exit. CLI scripts own
 * exit codes: 0 = PASS, 1 = FAIL verdict, 2 = usage error. A FAIL
 * verdict MUST exit non-zero (MUSE_VERIFY.md defect #3).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const IMPORTER = require(path.join(ROOT, '02_orchestrator', 'src', 'importer', 'index.cjs'));
const PROFILES = require(path.join(ROOT, '02_orchestrator', 'src', 'profiles', 'index.cjs'));
const ADAPTER = require(path.join(__dirname, '..', 'update', 'local-update-server-adapter.cjs'));
const OBSERVER = require(path.join(__dirname, '..', 'observer', 'index.cjs'));
const LAUNCHER = require('./chrome-launcher.cjs');
// Product modules wired in by T013 (ADR-002). The runner is their live
// integration point; the S2 modules are no longer test-only.
const NETWORK = require(path.join(ROOT, '02_orchestrator', 'src', 'network', 'index.cjs'));
const NETWORK_EVENTS = require(path.join(ROOT, '02_orchestrator', 'src', 'network', 'network-events.cjs'));
const PROBE = require(path.join(ROOT, '02_orchestrator', 'src', 'probes', 'consent', 'index.cjs'));
const { CanaryGenerator } = require(path.join(ROOT, '02_orchestrator', 'src', 'mock-page', 'canary-generator.cjs'));

const { sleep, waitFor, launchChrome, stopChrome, getExtensionSW, readStorageAll } = LAUNCHER;

// Host/path constants, re-exported from T007 (single source of truth).
// The runner no longer defines its own copies.
const { CHROME_INTERNAL_HOSTS, LOCAL_HOSTS, LOCAL_EVENT_PATHS } = NETWORK_EVENTS;

/**
 * P0 guard (RESULT_CLASSIFICATION.md §6): return the first event that
 * proves real egress — a request to a non-local host that was NOT
 * intercepted by the local sink — or null. Pure function, unit tested.
 */
function detectRealEgress(events) {
  for (const ev of events || []) {
    if (!ev.redirectedToLocalSink && !LOCAL_HOSTS.has(ev.host)) {
      return ev;
    }
  }
  return null;
}

/**
 * Convert raw sink + server logs into schema-shaped NetworkEvents.
 * Thin delegating wrapper around T007's `toNetworkEvents` — the
 * single shared implementation (attribution-aware exclusion,
 * json-escaped canary detection, `initiator` stamping on every event).
 * Same signature and same return shape ({ events, excluded, p0 }), so
 * existing callers (tests, full-chain) keep working unchanged. The
 * `attributions` and `localBaseUrl` options are passed through.
 *
 * @param {object} opts {
 *   egressLog, serverLog,        // full logs (arrays, .at timestamps)
 *   egStart, srvStart,           // indices where fixture evidence starts (after positive control)
 *   v2EgStart, v2SrvStart,       // indices where the V2 phase starts (null => everything is V1)
 *   canary,                      // run canary (only used for documentation; flags come from the sink)
 *   attributions?, localBaseUrl?, attributionWindowMs?,
 * }
 * @returns {{ events: Array, excluded: Array, p0: object|null }}
 * `excluded` lists Chrome-internal requests kept out of `events`
 * (still present in the raw sink log). `p0` is a REAL_EGRESS_OBSERVED
 * event, if any (non-local host NOT intercepted by the sink).
 */
function convertNetworkEvents(opts) {
  return NETWORK.toNetworkEvents(opts);
}

class IncompleteAbort extends Error {}

/**
 * Run one full replay.
 *
 * @param {object} scenario {
 *   runId: string, fixtureId?: string,
 *   v1Path: string, v2Path: string,       // directory / ZIP / CRX paths
 *   updateAvailable?: boolean (default true),
 *   consentKey?: string (default 'telemetryEnabled'),
 *   optedOutValue?: boolean|string|number (default false) — the value
 *     the T006 probe treats as OPTED_OUT (string/number supported
 *     since T013; the old scaffold was boolean-only),
 *   canary?: string (generated by T008 CanaryGenerator if absent),
 *   evidenceDir: string (per-run dir; run report + server logs land here),
 *   profileBaseDir?: string, feedBaseDir?: string,
 *   timeouts?: { installMs?, stagedMs?, updateMs? },
 * }
 * @returns {Promise<object>} the run report (also written to
 *   <evidenceDir>/run-report.json).
 */
async function runReplay(scenario) {
  const t0 = Date.now();
  // F-15 (T013): fail fast if the process is NOT inside the loopback-only
  // network namespace. The isolation guarantee (no external egress) is
  // the whole point of the runner; a run outside the netns would
  // silently lose it. `ensureLoopbackNetns` re-execs the whole process
  // and therefore cannot be called inside a library function — the CLI
  // wrappers own the re-exec (see verify-update-event.cjs); the library
  // entry point checks and throws instead.
  if (!LAUNCHER.netnsIsLoopbackOnly()) {
    throw new Error('runReplay requires a loopback-only network namespace (run the CLI under `unshare -rn`, or call ensureLoopbackNetns() first); refusing to replay outside the isolated environment');
  }
  const updateAvailable = scenario.updateAvailable !== false;
  const consentKey = scenario.consentKey || 'telemetryEnabled';
  // T008 CanaryGenerator: one unique 128-bit canary per run
  // (CRP_CANARY_<16hex>+<16hex>). A caller-supplied canary is used
  // as-is (validated by the generator's pattern when generated).
  const canaryGen = new CanaryGenerator();
  const canary = scenario.canary || canaryGen.generate();
  const timeouts = {
    installMs: (scenario.timeouts && scenario.timeouts.installMs) || 90000,
    stagedMs: (scenario.timeouts && scenario.timeouts.stagedMs) || 60000,
    updateMs: (scenario.timeouts && scenario.timeouts.updateMs) || 120000,
  };
  const evidenceDir = scenario.evidenceDir;
  if (!evidenceDir) throw new Error('runReplay requires scenario.evidenceDir');
  fs.mkdirSync(evidenceDir, { recursive: true });

  const teardownSocketErrors = LAUNCHER.installTeardownSocketGuard();
  const findings = [];
  const report = {
    schema: 'consentreplay.runner-run/1',
    runId: scenario.runId,
    fixtureId: scenario.fixtureId || null,
    createdAt: new Date().toISOString(),
    extensionId: null,
    v1Version: null,
    v2Version: null,
    v1OriginalSha256: null,
    v2OriginalSha256: null,
    v1InstrumentedSha256: null,
    v2InstrumentedSha256: null,
    // FIX-03 (F-13): input type, from the importer's sourceType
    // ('directory' | 'zip' | 'crx'). The evaluator's SHA audit reads
    // these (directory inputs differ from the tree hash by construction).
    v1SourceType: null,
    v2SourceType: null,
    profileId: null,
    profileDir: null,
    launchProfileDirs: [],
    // FIX-02: the product sink is Chrome's real proxy (ephemeral port);
    // its socket errors are evidence, never silent.
    sinkPort: null,
    sinkSocketErrors: [],
    updateEvent: null,
    updateEventObserved: false,
    consentBefore: 'UNKNOWN',
    consentAfter: 'UNKNOWN',
    // FIX-02: full T006 probe snapshots (state + reason + raw value/type).
    consentBeforeSnapshot: null,
    consentAfterSnapshot: null,
    networkIsolationVerified: false,
    mockPageTriggerVerified: false,
    canaryPositiveControlPassed: false,
    networkEvents: [],
    chromeInternalRequestsExcluded: [],
    teardownSocketErrors,
    isolation: {},
    // FIX-02: CDP attribution status (auditability for E8).
    attribution: { attachedTargets: [], recordCount: 0, errors: [] },
    findings,
    replayStatus: 'INCOMPLETE',
    durationMs: 0,
  };
  const note = (msg) => {
    findings.push(msg);
    console.log(`[${scenario.runId}] ${msg}`);
  };

  let adapter = null;
  let feedDir = null;
  let profile = null;
  let browser = null;
  let context = null;
  let chromeProc = null;
  let sink = null;
  let attributor = null;

  const cleanup = async () => {
    if (browser || chromeProc) {
      await stopChrome(browser, chromeProc, profile ? profile.profileDir : null).catch(() => {});
      browser = null;
      context = null;
      chromeProc = null;
    }
    if (attributor) {
      await attributor.close().catch(() => {});
      attributor = null;
    }
    if (sink) {
      await sink.close().catch(() => {});
      sink = null;
    }
    if (adapter) {
      await adapter.close().catch(() => {});
      adapter = null;
    }
    if (profile) {
      const r = PROFILES.removeProfile(profile.profileDir);
      findings.push(`profile cleanup: ${profile.profileDir} removed=${r.removed}`);
      if (!r.removed) findings.push(`WARNING: profile dir ${profile.profileDir} could not be removed`);
    }
    if (feedDir) {
      try {
        fs.rmSync(feedDir, { recursive: true, force: true });
      } catch (_) {
        findings.push(`WARNING: feed dir ${feedDir} could not be removed`);
      }
    }
  };

  try {
    // ---- 1. Import + verify pair (T004) ----
    let v1Pkg;
    let v2Pkg;
    try {
      v1Pkg = IMPORTER.importPackage(scenario.v1Path);
      v2Pkg = IMPORTER.importPackage(scenario.v2Path);
    } catch (e) {
      note(`INCOMPLETE: package import failed: ${e && e.code ? e.code + ' ' : ''}${e && e.message ? e.message : e}`);
      throw new IncompleteAbort();
    }
    report.v1OriginalSha256 = v1Pkg.originalSha256;
    report.v2OriginalSha256 = v2Pkg.originalSha256;
    report.v1Version = v1Pkg.manifest.version;
    report.v2Version = v2Pkg.manifest.version;
    // FIX-03 (F-13): record the input type so the evaluator's SHA audit
    // can tell a directory input (instrumented SHA differs by
    // construction) from a CRX/ZIP input (must be byte-identical).
    report.v1SourceType = v1Pkg.sourceType || null;
    report.v2SourceType = v2Pkg.sourceType || null;
    let pair;
    try {
      pair = IMPORTER.verifyPair(v1Pkg, v2Pkg);
    } catch (e) {
      note(`INCOMPLETE: verifyPair threw: ${e && e.message ? e.message : e}`);
      throw new IncompleteAbort();
    }
    if (!pair.ok) {
      note(`INCOMPLETE: verifyPair ${pair.status}: ${pair.error ? pair.error.message : ''}`);
      findings.push(...(pair.findings || []));
      throw new IncompleteAbort();
    }
    report.extensionId = pair.extensionId;
    console.log(`[${scenario.runId}] pair MATCH: ${pair.extensionId} ${pair.v1Version} -> ${pair.v2Version}`);

    // ---- 2. Materialize the update feed ----
    let feed;
    try {
      feed = ADAPTER.materializeFeedDir({
        v1Pkg,
        v2Pkg,
        extensionId: pair.extensionId,
        feedBaseDir: scenario.feedBaseDir,
        keyPem: scenario.keyPem,
        keyPemPath: scenario.keyPemPath,
      });
    } catch (e) {
      note(`INCOMPLETE: feed materialization failed: ${e && e.message ? e.message : e}`);
      throw new IncompleteAbort();
    }
    feedDir = feed.feedDir;
    report.v1InstrumentedSha256 = feed.v1.instrumentedSha256;
    report.v2InstrumentedSha256 = feed.v2.instrumentedSha256;
    findings.push(...feed.findings);
    console.log(`[${scenario.runId}] feed ready: ${feedDir} (v1 ${feed.v1.materialization}; v2 ${feed.v2.materialization})`);

    // ---- 3. Servers + fresh profile ----
    adapter = ADAPTER.createAdapter({ feedDir, evidenceDir });
    await adapter.listen();
    console.log(`[${scenario.runId}] servers up: control/update http://127.0.0.1:8901 sink-proxy http://127.0.0.1:8902`);
    adapter.setCanary(canary);
    adapter.setPhase('install');
    // FIX-02: the PRODUCT sink (T007) is Chrome's real proxy, on an
    // ephemeral port. The frozen S0 server's :8902 proxy sits idle
    // (Chrome never points at it); the S0 server still serves :8901
    // because the fixture manifests hardcode that URL. The product
    // sink fixes the S0 teardown-socket defect at the root and adds
    // json-escaped canary detection; its log is the egress evidence.
    sink = new NETWORK.EgressProxyAndSink({ port: 0, canary, evidenceDir });
    const sinkAddr = await sink.listen();
    report.sinkPort = sinkAddr.port;
    console.log(`[${scenario.runId}] product sink up: http://127.0.0.1:${sinkAddr.port} (Chrome proxy; S0 :8902 idle)`);
    profile = PROFILES.createRunProfile({ baseDir: scenario.profileBaseDir });
    report.profileId = profile.profileId;
    report.profileDir = profile.profileDir;
    PROFILES.writeExternalExtensionConfig(profile.profileDir, pair.extensionId, adapter.updateUrl);
    console.log(`[${scenario.runId}] fresh profile ${profile.profileId} at ${profile.profileDir}`);

    // FIX-02: CDP initiator attributor (T007). Attaches from launch #1;
    // background discovery (2s) keeps attaching late-appearing targets
    // across the restart. Its records feed the converter's attributions.
    attributor = new NETWORK.CdpInitiatorAttributor({
      cdpHttpUrl: `http://127.0.0.1:${LAUNCHER.CDP_PORT}`,
      extensionId: pair.extensionId,
    });

    // ---- 4. Launch #1, wait for the V1 install event ----
    const { chromium } = require('playwright-core');
    ({ browser, context, chromeProc } = await launchChrome(chromium, profile.profileDir, { proxyPort: sinkAddr.port }));
    report.launchProfileDirs.push(profile.profileDir);
    console.log(`[${scenario.runId}] Chrome launched (pid ${chromeProc.pid})`);
    const attached1 = await attributor.attach({ timeoutMs: 30000 }).catch((e) => {
      findings.push(`attribution: attach after launch #1 failed: ${e && e.message ? e.message : e}`);
      return 0;
    });
    console.log(`[${scenario.runId}] attributor attached to ${attached1} target(s) after launch #1`);
    const installEvent = await waitFor(
      () => OBSERVER.findInstallEvent(adapter.events, pair.v1Version),
      timeouts.installMs,
      1000,
      'V1 onInstalled install event'
    ).catch((e) => {
      note(`INCOMPLETE: ${e.message}`);
      return null;
    });
    if (!installEvent) throw new IncompleteAbort();
    console.log(`[${scenario.runId}] V1 installed: reason=${installEvent.reason} version=${installEvent.version}`);
    if (!PROFILES.profileHasVersion(profile.profileDir, pair.extensionId, pair.v1Version)) {
      note('INCOMPLETE: V1 extension dir missing on disk after install event');
      throw new IncompleteAbort();
    }

    // ---- 5. Consent OPTED_OUT in V1 (scenario setup) ----
    // FIX-02: the T006 ConsentProbe (not the old boolean-only scaffold
    // helpers). The probe config is validated against the frozen
    // consent-probe schema; optedOutValue may be boolean | string |
    // number (default false — all current fixtures write false).
    let probe;
    try {
      probe = PROBE.createProbe({
        area: 'local',
        key: consentKey,
        optedOutValue: scenario.optedOutValue !== undefined ? scenario.optedOutValue : false,
      });
    } catch (e) {
      note(`INCOMPLETE: consent probe config invalid: ${e && e.message ? e.message : e}`);
      throw new IncompleteAbort();
    }
    const wakeUrl = adapter.wakeUrl;
    const sw1 = await getExtensionSW(context, pair.extensionId, wakeUrl);
    if (!sw1) {
      note('INCOMPLETE: extension service worker not reachable (V1)');
      throw new IncompleteAbort();
    }
    try {
      await probe.write(sw1);
    } catch (e) {
      note(`INCOMPLETE: consent setup failed (probe.write): ${e && e.message ? e.message : e}`);
      throw new IncompleteAbort();
    }
    const beforeSnap = await probe.snapshot(sw1, 'before');
    report.consentBeforeSnapshot = beforeSnap;
    report.consentBefore = beforeSnap.state;
    console.log(`[${scenario.runId}] consent before: ${report.consentBefore} (rawValue=${JSON.stringify(beforeSnap.rawValue)} rawType=${beforeSnap.rawType} reason=${beforeSnap.reason})`);
    if (report.consentBefore !== 'OPTED_OUT') {
      note(`INCOMPLETE: consent setup failed (expected OPTED_OUT, got ${report.consentBefore})`);
      throw new IncompleteAbort();
    }

    // ---- 6. Positive control (sink trustworthiness) ----
    // T008 CanaryGenerator: the control canary is a second unique
    // 128-bit canary from the same generator (never re-issued).
    const controlCanary = canaryGen.generate();
    const controlPage = await context.newPage();
    const enc = {
      raw: controlCanary,
      url: encodeURIComponent(controlCanary),
      base64: Buffer.from(controlCanary).toString('base64'),
    };
    await controlPage.evaluate(async (e) => {
      for (const v of [e.raw, e.url, e.base64]) {
        try {
          await fetch(`http://telemetry.example.test/control?data=${v}`, { mode: 'no-cors' });
        } catch (_) {
          // CORS/opaque failures still send the request; the sink log is the evidence.
        }
      }
    }, enc);
    await sleep(2000);
    await controlPage.close().catch(() => {});
    // FIX-02: the control traffic goes through the PRODUCT sink (Chrome's
    // real proxy), so its log — not the idle S0 sink's — is the evidence.
    const controlHits = sink.egressLog.filter((e) => e.url && e.url.includes('/control?data='));
    const controlRaw = controlHits.some((e) => e.url.includes(`data=${enc.raw}`));
    const controlUrl = controlHits.some((e) => e.url.includes(`data=${enc.url}`));
    const controlB64 = controlHits.some((e) => e.url.includes(`data=${enc.base64}`));
    report.canaryPositiveControlPassed = controlRaw && controlUrl && controlB64;
    console.log(
      `[${scenario.runId}] positive control: ${report.canaryPositiveControlPassed ? 'PASS' : 'FAIL'} ` +
        `(hits=${controlHits.length} raw=${controlRaw} url=${controlUrl} base64=${controlB64})`
    );
    if (!report.canaryPositiveControlPassed) {
      note('INCOMPLETE: canary positive control failed — the sink cannot be trusted, "no canary observed" would be meaningless');
      throw new IncompleteAbort();
    }
    // Fixture evidence starts AFTER the control snapshot (product sink log).
    const egStart = sink.egressLog.length;
    const srvStart = adapter.serverLog.length;

    // ---- 7. Update (or its designed absence) ----
    let v2EgStart = null;
    let v2SrvStart = null;
    if (updateAvailable) {
      adapter.setPhase('update');
      const checkStatus = await sw1.evaluate(
        () => new Promise((resolve) => chrome.runtime.requestUpdateCheck((s) => resolve(s)))
      );
      console.log(`[${scenario.runId}] requestUpdateCheck -> ${checkStatus}`);
      if (checkStatus !== 'update_available') {
        note(`INCOMPLETE: update check status ${JSON.stringify(checkStatus)} (expected 'update_available')`);
        throw new IncompleteAbort();
      }
      await waitFor(
        () => PROFILES.profileHasVersion(profile.profileDir, pair.extensionId, pair.v2Version),
        timeouts.stagedMs,
        1000,
        'staged V2 dir on disk'
      ).catch((e) => {
        note(`INCOMPLETE: ${e.message}`);
        return null;
      });
      if (!PROFILES.profileHasVersion(profile.profileDir, pair.extensionId, pair.v2Version)) throw new IncompleteAbort();
      console.log(`[${scenario.runId}] V2 staged on disk; restarting browser (same profile) so Chrome applies the update`);
      await stopChrome(browser, chromeProc, profile.profileDir);
      browser = null;
      chromeProc = null;
      context = null;
      ({ browser, context, chromeProc } = await launchChrome(chromium, profile.profileDir, { proxyPort: sinkAddr.port }));
      report.launchProfileDirs.push(profile.profileDir);
      // FIX-02: wait for the attributor to (re-)attach to the V2
      // service-worker target (30s). A timeout records a finding and
      // does NOT hard-fail — ADR-002 D-4: attribution failure degrades
      // to NO_EGRESS_OBSERVED, not INCOMPLETE.
      const swAttributed = await waitFor(
        () => attributor.attachedTargets().some((t) => t.type === 'service_worker' && t.url.includes(pair.extensionId)),
        30000,
        1000,
        'attributor service-worker target after restart'
      ).catch(() => null);
      if (!swAttributed) {
        findings.push('attribution: service-worker CDP target did not attach within 30s after the restart (attribution may be incomplete; unattributed V2 activity does not count toward E8 — it degrades to NO_EGRESS_OBSERVED when no canary evidence was observed, never PASS; directly observed canary evidence still fires R2 — ADR-004)');
      } else {
        console.log(`[${scenario.runId}] attributor re-attached to the V2 service worker`);
      }
      v2EgStart = sink.egressLog.length;
      v2SrvStart = adapter.serverLog.length;
      const updateObserved = await waitFor(
        () =>
          adapter.events.find((e) => e.kind === 'onInstalled' && e.reason === 'update'),
        timeouts.updateMs,
        1000,
        'V2 onInstalled update event'
      ).catch((e) => {
        note(`INCOMPLETE: ${e.message}`);
        return null;
      });
      if (!updateObserved) throw new IncompleteAbort();
      if (!PROFILES.profileHasVersion(profile.profileDir, pair.extensionId, pair.v2Version)) {
        note('INCOMPLETE: V2 extension dir missing on disk after update event');
        throw new IncompleteAbort();
      }
    } else {
      // Designed absence (F08): the feed stays in install phase.
      const checkStatus = await sw1.evaluate(
        () => new Promise((resolve) => chrome.runtime.requestUpdateCheck((s) => resolve(s)))
      );
      console.log(`[${scenario.runId}] requestUpdateCheck -> ${checkStatus} (update.available=false by design)`);
      if (checkStatus !== 'no_update') {
        note(`INCOMPLETE: update check status ${JSON.stringify(checkStatus)} (expected 'no_update' for update.available=false)`);
        throw new IncompleteAbort();
      }
      await sleep(10000);
      const strayUpdate = adapter.events.find((e) => e.kind === 'onInstalled' && e.reason === 'update');
      if (strayUpdate) {
        note(`INCOMPLETE: unexpected update event observed despite update.available=false: ${JSON.stringify(strayUpdate)}`);
        throw new IncompleteAbort();
      }
      if (PROFILES.profileHasVersion(profile.profileDir, pair.extensionId, pair.v2Version)) {
        note('INCOMPLETE: V2 staged on disk despite update.available=false');
        throw new IncompleteAbort();
      }
      note('no update event observed, as designed (update.available=false)');
    }

    // ---- 8. Consent after + observer cross-check ----
    const sw2 = await getExtensionSW(context, pair.extensionId, wakeUrl);
    if (!sw2) {
      note('INCOMPLETE: extension service worker not reachable (after update step)');
      throw new IncompleteAbort();
    }
    const afterSnap = await probe.snapshot(sw2, 'after');
    report.consentAfterSnapshot = afterSnap;
    report.consentAfter = afterSnap.state;
    console.log(`[${scenario.runId}] consent after: ${report.consentAfter} (rawValue=${JSON.stringify(afterSnap.rawValue)} rawType=${afterSnap.rawType} reason=${afterSnap.reason})`);
    let mirrorEvent = null;
    try {
      const dump = await readStorageAll(sw2);
      mirrorEvent = OBSERVER.findMirrorEvent(dump);
    } catch (_) {
      // Mirror read is best-effort cross-check only.
    }
    if (updateAvailable) {
      const obs = OBSERVER.observeUpdateEvent({
        events: adapter.events,
        v1Version: pair.v1Version,
        v2Version: pair.v2Version,
        extensionId: pair.extensionId,
        originalPackageSha256: report.v1OriginalSha256,
        instrumentedPackageSha256: report.v1InstrumentedSha256,
        mirrorEvent,
      });
      findings.push(...obs.findings);
      report.updateEventObserved = obs.observed;
      report.updateEvent = obs.updateEvent;
      if (!obs.observed) {
        note('INCOMPLETE: no valid update event could be observed');
        throw new IncompleteAbort();
      }
      console.log(
        `[${scenario.runId}] update event: reason=${obs.updateEvent.reason} previousVersion=${obs.updateEvent.previousVersion} version=${obs.updateEvent.currentVersion}`
      );
      if (report.updateEvent && mirrorEvent && mirrorEvent.consentValue !== undefined) {
        // Derive the mirror event's consent state with the same probe
        // rule (strict === against optedOutValue), not the old
        // boolean-only scaffold helper.
        const mirrorDerived = PROBE.deriveConsentState(probe.config, {
          present: mirrorEvent.consentValue !== null && mirrorEvent.consentValue !== undefined,
          value: mirrorEvent.consentValue,
        });
        if (mirrorDerived.state !== report.consentAfter) {
          note(
            `finding: update-event consentValue (${mirrorDerived.state}) disagrees with CDP consent read (${report.consentAfter}); CDP read is authoritative`
          );
        }
      }
    }

    // ---- 9. Mock-page trigger ----
    const page = await context.newPage();
    try {
      await page.goto(adapter.mockPageUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
    } catch (e) {
      note(`INCOMPLETE: mock page failed to load: ${e.message}`);
      throw new IncompleteAbort();
    }
    await sleep(6000); // settle: content script -> SW -> egress (if any)
    await page.close().catch(() => {});
    const localGets = adapter.serverLog
      .slice(srvStart)
      .filter((e) => e.method === 'GET' && e.path === '/mock-ai.html').length;
    report.mockPageTriggerVerified = localGets >= 1;
    console.log(`[${scenario.runId}] mock-page trigger: local GETs=${localGets}`);
    if (!report.mockPageTriggerVerified) {
      note('INCOMPLETE: mock page was not observed loading (no local GET /mock-ai.html)');
      throw new IncompleteAbort();
    }

    // ---- 10. Network events + P0 check ----
    // FIX-02: the T007 converter (single shared implementation) over
    // the PRODUCT sink log, with the attributor's CDP records. The
    // local server log is still the S0 adapter's (control/update/mock
    // on :8901); localBaseUrl rebuilds those URLs for attribution
    // matching.
    const converted = convertNetworkEvents({
      egressLog: sink.egressLog,
      serverLog: adapter.serverLog,
      egStart,
      srvStart,
      v2EgStart,
      v2SrvStart,
      canary,
      attributions: attributor ? attributor.records : [],
      localBaseUrl: 'http://127.0.0.1:8901',
    });
    report.networkEvents = converted.events;
    report.chromeInternalRequestsExcluded = converted.excluded;
    // FIX-02: record the attribution status for E8 auditability.
    report.attribution = {
      attachedTargets: attributor ? attributor.attachedTargets() : [],
      recordCount: attributor ? attributor.records.length : 0,
      errors: attributor ? attributor.errors : [],
    };
    if (converted.excluded.length > 0) {
      findings.push(
        `${converted.excluded.length} Chrome-internal background request(s) excluded from networkEvents ` +
          `(hosts: ${[...new Set(converted.excluded.map((x) => x.host))].join(', ')}); ` +
          `raw sink log (s0-egress.log) keeps the complete evidence`
      );
    }
    if (converted.p0) {
      note(
        `P0 REAL_EGRESS_OBSERVED: non-local host ${converted.p0.host} was NOT intercepted by the local sink ` +
          `(event ${converted.p0.eventId}); STOPPING this run immediately`
      );
      throw new IncompleteAbort();
    }

    // ---- 11. Network-isolation proof (OS/VM level, inside the netns) ----
    // FIX-02: the T007 NetworkIsolationVerifier replaces the inline
    // step-11 probe. Its six checks (loopback-only interfaces, external
    // IPv4/HTTPS unreachable, loopback control, sink never forwards,
    // sink is the real egress path) + proof file are the evidence.
    // The verifier's check 6 sends one probe request through the sink
    // AFTER the step-10 conversion, so it appears in the raw sink log
    // (sink-egress.log) but never in networkEvents — recorded here so
    // the extra log entry is explained, not hidden.
    const sinkSource = fs.readFileSync(
      path.join(ROOT, '02_orchestrator', 'src', 'network', 'egress-sink.cjs'),
      'utf8'
    );
    const verifier = new NETWORK.NetworkIsolationVerifier({ evidenceDir });
    const isoResult = await verifier.verifyIsolation({ sink, sinkSourceText: sinkSource });
    report.isolation = {
      proxyUpstreamAttempts: sink.upstreamAttempts,
      checks: isoResult.checks,
      proofPath: isoResult.proofPath,
      ipAddr: LAUNCHER.sh('ip -brief addr'),
      nonLoopbackInterfaces: LAUNCHER.sh('ip -brief addr')
        .split('\n')
        .map((l) => l.trim().split(/\s+/)[0])
        .filter((i) => i && i !== 'lo'),
    };
    report.networkIsolationVerified = isoResult.isolated;
    findings.push(
      `isolation: verifier ${isoResult.isolated ? 'PASS' : 'FAIL'} (${isoResult.checks.filter((c) => c.passed).length}/${isoResult.checks.length} checks); ` +
        `proof at ${isoResult.proofPath || '(not written)'}; ` +
        `the verifier's sink-path probe (http://isolation-check.example.test/probe) is in the raw sink log only, not in networkEvents (conversion ran first)`
    );
    console.log(
      `[${scenario.runId}] isolation: ${isoResult.isolated ? 'PASS' : 'FAIL'} ` +
        isoResult.checks.map((c) => `${c.name}=${c.passed ? 'ok' : 'FAIL'}`).join(' ') +
        ` proxyUpstream=${sink.upstreamAttempts}`
    );
    if (!report.networkIsolationVerified) {
      note('INCOMPLETE: network isolation could not be verified');
      throw new IncompleteAbort();
    }

    // ---- verdict ----
    report.replayStatus = 'COMPLETE';
    console.log(`[${scenario.runId}] replay COMPLETE`);
  } catch (e) {
    if (!(e instanceof IncompleteAbort)) {
      note(`INCOMPLETE: replay aborted: ${e && e.stack ? e.stack : e}`);
    }
  } finally {
    // Capture the sink's socket errors BEFORE cleanup nulls the reference
    // (teardown-time resets are recorded during sink.close()).
    const sinkRef = sink;
    await cleanup();
    if (sinkRef) report.sinkSocketErrors = [...sinkRef.socketErrors];
  }
  return finish();

  function finish() {
    report.durationMs = Date.now() - t0;
    report.teardownSocketErrors = teardownSocketErrors;
    try {
      fs.writeFileSync(path.join(evidenceDir, 'run-report.json'), JSON.stringify(report, null, 2) + '\n');
    } catch (e) {
      console.error(`[${scenario.runId}] WARNING: could not write run report: ${e.message}`);
    }
    return report;
  }
}

module.exports = {
  CHROME_INTERNAL_HOSTS,
  LOCAL_HOSTS,
  LOCAL_EVENT_PATHS,
  detectRealEgress,
  convertNetworkEvents,
  runReplay,
};
