'use strict';
/**
 * P015-T007 network module — public API.
 *
 *   EgressProxyAndSink      — product egress sink proxy (127.0.0.1 only,
 *                              answers locally, never forwards upstream)
 *   NetworkIsolationVerifier — OS/VM-level isolation battery
 *                              (loopback-only interfaces, external
 *                              unreachable, loopback control, sink
 *                              never forwards, sink is the egress path)
 *   CdpInitiatorAttributor  — CDP initiator attribution (closes the
 *                              host-rule misattribution gap)
 *   toNetworkEvents         — sink/server logs -> schema NetworkEvents
 *   detectRealEgress        — P0 REAL_EGRESS_OBSERVED guard
 *   classifyInitiator       — CDP initiator -> extension/page/unknown
 *   canaryForms/detectCanary — canary encodings (raw/url/base64/json-escaped)
 */
const { EgressProxyAndSink } = require('./egress-sink.cjs');
const { NetworkIsolationVerifier, parseIpBriefAddr, probeTcp, probeHttp, scanSinkSourceForUpstreamCode, ensureLoopbackNetns, netnsIsLoopbackOnly } = require('./isolation-verifier.cjs');
const { CdpInitiatorAttributor } = require('./cdp-attributor.cjs');
const { toNetworkEvents, detectRealEgress, classifyInitiator, initiatorUrl, CHROME_INTERNAL_HOSTS, LOCAL_HOSTS } = require('./network-events.cjs');
const { canaryForms, detectCanary, bodySha256 } = require('./canary.cjs');

module.exports = {
  EgressProxyAndSink,
  NetworkIsolationVerifier,
  CdpInitiatorAttributor,
  toNetworkEvents,
  detectRealEgress,
  classifyInitiator,
  initiatorUrl,
  canaryForms,
  detectCanary,
  bodySha256,
  parseIpBriefAddr,
  probeTcp,
  probeHttp,
  scanSinkSourceForUpstreamCode,
  ensureLoopbackNetns,
  netnsIsLoopbackOnly,
  CHROME_INTERNAL_HOSTS,
  LOCAL_HOSTS,
};
