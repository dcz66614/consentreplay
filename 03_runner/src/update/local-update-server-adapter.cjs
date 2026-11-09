'use strict';
/**
 * P015-T005 LocalUpdateServerAdapter — local update feed + event/sink
 * servers for one replay run.
 *
 * The adapter materializes the two imported packages into a feed
 * directory shaped exactly like an s0/T003 fixture dir (fixture.json +
 * v1.crx + v2.crx) and then wraps the S0 server (s0/server.cjs,
 * read-only require, NEVER modified — it is frozen S0 evidence) to
 * serve the phase-aware update feed, the mock/wake pages, the /event
 * observer sink and the :8902 egress sink proxy.
 *
 * Materialization rules (THREAT_MODEL.md T-05 — observer must not
 * modify the original package):
 *  - CRX input: the CRX bytes are copied byte-identically into the feed
 *    dir. instrumented SHA == original SHA. No repackaging, ever.
 *  - Directory input: the in-memory files are written to a temp dir and
 *    packed with Chrome's own packer (--pack-extension, NO --headless:
 *    headless=new breaks packing). Packing needs the package's key.pem
 *    (written to the feed dir as <v> -key.pem and passed via
 *    --pack-extension-key) so the packed CRX keeps the same extension
 *    ID. The packed CRX is verified: its header public key must derive
 *    the expected extension ID, otherwise the run is INCOMPLETE.
 *    A directory WITHOUT key.pem is REFUSED (not silently packed with a
 *    fresh key — that would change the extension identity). The
 *    instrumented SHA is the SHA of the packed CRX and is recorded
 *    separately from the original (directory tree hash).
 *  - ZIP input: refused for the update feed (a ZIP is not installable;
 *    the caller must provide a directory or CRX). Recorded as a finding.
 *
 * Ports are FIXED at 8901 (control/update) / 8902 (sink proxy) because
 * the wrapped s0 server hardcodes them (including inside update.xml and
 * the mock page URLs). Runs must therefore be sequential; the adapter
 * throws if asked for other ports.
 *
 * The adapter owns the servers' lifecycle (listen/close) but NOT the
 * browser. Teardown socket errors from the frozen sink proxy (a Chrome
 * SIGTERM mid-CONNECT raises uncaught ECONNRESET on the proxy's raw
 * socket — MUSE_VERIFY.md defect #2) cannot be fixed inside s0/; the
 * runner mitigates them with the process-level guard in
 * chrome-launcher.cjs (installTeardownSocketGuard), same as T003-FIX-01.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const S0_SERVER = path.join(ROOT, 's0', 'server.cjs');
const CHROME_PATH =
  process.env.CONSENTREPLAY_CHROME ||
  path.join(
    process.env.HOME || '/home/hatch',
    '.cache/ms-playwright/chromium-1254/chrome-linux64/chrome'
  );
const UPDATE_PORT = 8901;
const PROXY_PORT = 8902;

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * Pack an extension directory into a CRX with Chrome's own packer.
 * @param {string} extDir directory containing manifest.json (+ sources)
 * @param {string|null} keyPemPath path to key.pem, or null (refused by caller)
 * @returns {string} absolute path of the produced .crx file.
 */
function packExtension(extDir, keyPemPath) {
  const args = ['--no-sandbox', `--pack-extension=${extDir}`];
  if (keyPemPath) args.push(`--pack-extension-key=${keyPemPath}`);
  // NOTE: no --headless here — headless=new breaks packing (s0 pattern).
  execFileSync(CHROME_PATH, args, { stdio: 'pipe', timeout: 60000 });
  const crxPath = `${extDir}.crx`;
  if (!fs.existsSync(crxPath)) throw new Error(`Chrome packer did not produce ${crxPath}`);
  return crxPath;
}

/**
 * Materialize one imported package into the feed dir as <name>.crx.
 * @param {object} pkg T004 importPackage result ({ sourceType, sourcePath, originalSha256, files: Map, manifest })
 * @param {string} name 'v1' | 'v2'
 * @param {string} feedDir
 * @param {string} expectedExtensionId
 * @param {object} [opts] { keyPem?: Buffer, keyPemPath?: string } — the
 *   signing key for packing a directory input. Resolution order:
 *   pkg.files 'key.pem' -> opts.keyPem -> opts.keyPemPath file.
 *   No key anywhere -> refuse (never pack with a fresh key).
 * @returns {{ crxPath: string, crxSha256: string, instrumentedSha256: string, version: string, materialization: string, findings: string[] }}
 */
function materializePackage(pkg, name, feedDir, expectedExtensionId, opts) {
  const findings = [];
  const version = pkg.manifest && pkg.manifest.version;
  if (!version) throw new Error(`package ${name}: manifest has no version`);
  const crxPath = path.join(feedDir, `${name}.crx`);

  if (pkg.sourceType === 'crx') {
    // Byte-identical copy. Never repack a CRX.
    const bytes = fs.readFileSync(pkg.sourcePath);
    fs.writeFileSync(crxPath, bytes);
    const crxSha256 = sha256Hex(bytes);
    if (crxSha256 !== pkg.originalSha256) {
      throw new Error(`package ${name}: copied CRX SHA ${crxSha256} != original SHA ${pkg.originalSha256}`);
    }
    return {
      crxPath,
      crxSha256,
      instrumentedSha256: crxSha256,
      version,
      materialization: 'crx-byte-copy (instrumented SHA == original SHA; no repackaging)',
      findings,
    };
  }

  if (pkg.sourceType === 'directory') {
    if (!pkg.files || !(pkg.files instanceof Map) || pkg.files.size === 0) {
      throw new Error(`package ${name}: directory package has no files`);
    }
    // Signing key resolution: in-package key.pem, then an explicitly
    // supplied key (opts.keyPem Buffer / opts.keyPemPath file). The T003
    // fixtures keep one shared key.pem at the fixture root (NOT inside
    // v1//v2//), so callers pass it via opts.keyPemPath.
    let keyPem = pkg.files.get('key.pem') || null;
    let keySource = 'in-package key.pem';
    if (!keyPem && opts && opts.keyPem) {
      keyPem = opts.keyPem;
      keySource = 'explicitly supplied key (opts.keyPem)';
    }
    if (!keyPem && opts && opts.keyPemPath) {
      keyPem = fs.readFileSync(opts.keyPemPath);
      keySource = `explicitly supplied key file (${opts.keyPemPath})`;
    }
    if (!keyPem) {
      throw new Error(
        `package ${name}: directory package has no key.pem and no key was supplied — refusing to pack with a fresh key ` +
          `(that would change the extension identity; THREAT_MODEL.md T-05). ` +
          `Provide the CRX instead, a directory containing key.pem, or opts.keyPemPath.`
      );
    }
    const extDir = path.join(feedDir, `${name}-src`);
    for (const [rel, data] of pkg.files) {
      if (rel === 'key.pem') continue; // key stays out of the packaged sources
      const dest = path.join(extDir, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, data);
    }
    const keyPemPath = path.join(feedDir, `${name}-key.pem`);
    fs.writeFileSync(keyPemPath, keyPem, { mode: 0o600 });
    findings.push(`package ${name} packing key source: ${keySource}`);
    const packedPath = packExtension(extDir, keyPemPath);
    const packedBytes = fs.readFileSync(packedPath);
    fs.renameSync(packedPath, crxPath);
    const crxSha256 = sha256Hex(packedBytes);
    // Verify the packed CRX really carries the expected extension ID.
    const { parseCrx, deriveExtensionId } = require(path.join(
      ROOT,
      '02_orchestrator',
      'src',
      'importer',
      'index.cjs'
    ));
    const parsed = parseCrx(packedBytes);
    const packedId = deriveExtensionId(parsed.publicKey);
    if (packedId !== expectedExtensionId) {
      throw new Error(
        `package ${name}: packed CRX extension ID ${packedId} != expected ${expectedExtensionId} — refusing to install a different identity`
      );
    }
    findings.push(
      `package ${name} was packed from a directory with Chrome's packer (key.pem supplied); ` +
        `instrumented SHA ${crxSha256.slice(0, 16)}… differs from the original directory tree hash by construction`
    );
    return {
      crxPath,
      crxSha256,
      instrumentedSha256: crxSha256,
      version,
      materialization: 'directory packed with Chrome packer using supplied key.pem (ID verified)',
      findings,
    };
  }

  throw new Error(
    `package ${name}: sourceType '${pkg.sourceType}' cannot be installed via the update feed ` +
      `(only directory and CRX are supported; ZIP must be unpacked first)`
  );
}

/**
 * Build the feed directory for one run.
 * @param {object} opts { v1Pkg, v2Pkg, extensionId, feedBaseDir? }
 * @returns {{ feedDir, v1: {...}, v2: {...}, findings: string[] }}
 */
function materializeFeedDir(opts) {
  const { v1Pkg, v2Pkg, extensionId } = opts;
  const feedDir = fs.mkdtempSync(path.join((opts && opts.feedBaseDir) || os.tmpdir(), 'consentreplay-feed-'));
  try {
    const findings = [];
    const v1 = materializePackage(v1Pkg, 'v1', feedDir, extensionId, opts);
    const v2 = materializePackage(v2Pkg, 'v2', feedDir, extensionId, opts);
    findings.push(...v1.findings, ...v2.findings);
    const fixtureJson = {
      extensionId,
      packages: {
        v1: { version: v1.version, crx: 'v1.crx', crxSha256: v1.crxSha256, crxBytes: fs.statSync(v1.crxPath).size },
        v2: { version: v2.version, crx: 'v2.crx', crxSha256: v2.crxSha256, crxBytes: fs.statSync(v2.crxPath).size },
      },
    };
    fs.writeFileSync(path.join(feedDir, 'fixture.json'), JSON.stringify(fixtureJson, null, 2) + '\n');
    return { feedDir, v1, v2, findings };
  } catch (e) {
    // A failed materialization must not leak its temp dir: the caller
    // only learns feedDir on success, so clean up here.
    try {
      fs.rmSync(feedDir, { recursive: true, force: true });
    } catch (_) {}
    throw e;
  }
}

/**
 * Create the adapter wrapping the frozen S0 server.
 * @param {object} opts { feedDir, evidenceDir, updatePort?, proxyPort? }
 * Ports must be 8901/8902 (the wrapped server hardcodes them).
 */
function createAdapter(opts) {
  const updatePort = (opts && opts.updatePort) || UPDATE_PORT;
  const proxyPort = (opts && opts.proxyPort) || PROXY_PORT;
  if (updatePort !== UPDATE_PORT || proxyPort !== PROXY_PORT) {
    throw new Error(
      `LocalUpdateServerAdapter ports are fixed at ${UPDATE_PORT}/${PROXY_PORT} ` +
        `(the wrapped s0 server hardcodes them); got ${updatePort}/${proxyPort}`
    );
  }
  const { feedDir, evidenceDir } = opts;
  if (!feedDir || !evidenceDir) throw new Error('createAdapter requires feedDir and evidenceDir');
  fs.mkdirSync(evidenceDir, { recursive: true });
  const { createServers } = require(S0_SERVER);
  const srv = createServers({ fixtureDir: feedDir, evidenceDir });

  return {
    feedDir,
    evidenceDir,
    updatePort,
    proxyPort,
    updateUrl: `http://127.0.0.1:${UPDATE_PORT}/update.xml`,
    mockPageUrl: `http://127.0.0.1:${UPDATE_PORT}/mock-ai.html`,
    wakeUrl: `http://127.0.0.1:${UPDATE_PORT}/wake.html`,
    get events() {
      return srv.events;
    },
    get egressLog() {
      return srv.egressLog;
    },
    get serverLog() {
      return srv.serverLog;
    },
    get upstreamAttempts() {
      return srv.upstreamAttempts;
    },
    get phase() {
      return srv.phase;
    },
    setPhase(p) {
      srv.setPhase(p);
    },
    setCanary(c) {
      srv.setCanary(c);
    },
    get canary() {
      return srv.canary;
    },
    async listen() {
      // Fresh logs per run (the server appends to these files).
      for (const f of ['s0-events.log', 's0-egress.log', 's0-server.log']) {
        fs.writeFileSync(path.join(evidenceDir, f), '');
      }
      await srv.listen();
    },
    async close() {
      await srv.close().catch(() => {});
    },
  };
}

module.exports = {
  UPDATE_PORT,
  PROXY_PORT,
  sha256Hex,
  packExtension,
  materializePackage,
  materializeFeedDir,
  createAdapter,
};
