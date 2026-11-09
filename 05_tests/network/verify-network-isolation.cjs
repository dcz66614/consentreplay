'use strict';
/**
 * P015-T007 `npm run verify:network-isolation`.
 *
 * Runs the full OS/VM-level isolation battery inside the loopback-only
 * network namespace and writes a proof file. Re-execs under
 * `unshare -rn` when not already isolated (same pattern as T005's
 * chrome-launcher.ensureLoopbackNetns).
 *
 * Checks (NetworkIsolationVerifier.verifyIsolation):
 *   1. interfaces-loopback-only — `ip -brief addr` lists ONLY `lo`
 *   2. external-ipv4-unreachable — direct TCP to 203.0.113.1:80 fails
 *   3. external-https-unreachable — direct TCP to example.com:443 fails
 *   4. loopback-control — local 127.0.0.1 server answers 200
 *   5. sink-no-upstream — product sink upstreamAttempts=0 AND its
 *      source contains no upstream connect/request/fetch code
 *   6. sink-is-egress-path — one request through the sink is answered
 *      locally (200) and recorded in the sink log
 *
 * Usage:
 *   node 05_tests/network/verify-network-isolation.cjs [--evidence-dir <dir>]
 * Exit codes: 0 = PASS (isolated), 1 = FAIL (NOT isolated — any run
 * relying on this environment must be INCOMPLETE), 2 = usage error.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const NETWORK = require(path.join(ROOT, '02_orchestrator', 'src', 'network', 'index.cjs'));
const { EgressProxyAndSink, NetworkIsolationVerifier, ensureLoopbackNetns } = NETWORK;

function usage() {
  console.log('usage: node 05_tests/network/verify-network-isolation.cjs [--evidence-dir <dir>]');
}

async function main() {
  // Must run inside the loopback-only netns; re-exec if needed.
  // (Returns true when execution continues in this process.)
  ensureLoopbackNetns(process.argv);

  const args = process.argv.slice(2).filter((a) => a !== '--isolated');
  let evidenceDir = path.join(ROOT, '07_evidence', 't007', 'isolation');
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--evidence-dir' && args[i + 1]) {
      evidenceDir = args[i + 1];
      i++;
    } else if (args[i] === '--help' || args[i] === '-h') {
      usage();
      return;
    } else {
      console.error(`unknown argument: ${args[i]}`);
      usage();
      process.exitCode = 2;
      return;
    }
  }

  const sink = new EgressProxyAndSink({ port: 0, canary: '' });
  await sink.listen();
  try {
    const sinkSource = fs.readFileSync(
      path.join(ROOT, '02_orchestrator', 'src', 'network', 'egress-sink.cjs'),
      'utf8',
    );
    const verifier = new NetworkIsolationVerifier({ evidenceDir });
    const result = await verifier.verifyIsolation({ sink, sinkSourceText: sinkSource });
    console.log(result.proofText);
    if (result.proofPath) console.log(`proof written: ${result.proofPath}`);
    console.log(`\nverify:network-isolation — ${result.isolated ? 'PASS (isolated)' : 'FAIL (NOT isolated)'}`);
    process.exitCode = result.isolated ? 0 : 1;
  } finally {
    await sink.close();
  }
}

main().catch((err) => {
  console.error(`verify:network-isolation crashed: ${err && err.stack ? err.stack : err}`);
  process.exitCode = 1;
});
