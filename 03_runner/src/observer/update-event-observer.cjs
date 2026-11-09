'use strict';
/**
 * P015-T005 UpdateEventObserver — collect and validate onInstalled
 * update events for one replay run.
 *
 * The observer channel is the extension's own service worker posting
 * onInstalled events to the local /event sink (the fixture SWs contain
 * this observer code; the S0 server collects the posts). The observer
 * NEVER modifies the original package (THREAT_MODEL.md T-05): it only
 * reads the events the extension reports, plus a cross-check read of
 * the mirrored last-event record in chrome.storage.local (the SW writes
 * it there so the harness can verify the event via CDP even if the POST
 * is lost).
 *
 * A real update event must satisfy ALL of (THREAT_MODEL.md T-06):
 *   reason === 'update'
 *   previousVersion === V1.version (exactly)
 *   currentVersion  === V2.version (exactly)
 *   observerInstrumented === true (the event arrived through the
 *   observer channel)
 * `reason='install'` / `'chrome_update'` / a mock event / a fresh
 * install are all INVALID as update evidence.
 *
 * Strictness rule: the sink POST is the primary evidence. If no sink
 * event exists, the update is UNOBSERVED (INCOMPLETE) even if a storage
 * mirror exists — the mirror is a cross-check, not a replacement. The
 * finding records whether a mirror was present, so a lost POST stays
 * visible instead of silent.
 *
 * The observer does not classify the replay result (that is T009's
 * evaluator). It returns the UpdateEventEvidence (plan §4.3 shape) or
 * null, plus findings, and the runner decides replayStatus.
 */
const VALID_REASONS = ['install', 'update', 'chrome_update', 'shared_module_update', 'unknown'];

/**
 * Find the install event (V1) in the collected events.
 * @param {Array} events adapter events (each { kind, reason, version, ... })
 * @param {string} v1Version
 * @returns {object|null} the install event, or null.
 */
function findInstallEvent(events, v1Version) {
  return (
    (events || []).find(
      (e) => e && e.kind === 'onInstalled' && e.reason === 'install' && e.version === v1Version
    ) || null
  );
}

/**
 * Find and validate the update event (V2) in the collected events.
 * @param {object} opts { events, v1Version, v2Version, extensionId, originalPackageSha256, instrumentedPackageSha256, mirrorEvent? }
 * @returns {{ observed: boolean, updateEvent: object|null, findings: string[] }}
 */
function observeUpdateEvent(opts) {
  const { events, v1Version, v2Version, extensionId, originalPackageSha256, instrumentedPackageSha256 } = opts;
  const findings = [];
  const list = Array.isArray(events) ? events : [];
  const candidates = list.filter((e) => e && e.kind === 'onInstalled' && e.reason === 'update');
  const valid = candidates.filter(
    (e) => e.previousVersion === v1Version && e.version === v2Version
  );
  const stray = list.filter(
    (e) => e && e.kind === 'onInstalled' && (e.reason === 'chrome_update' || e.reason === 'shared_module_update')
  );
  if (stray.length > 0) {
    findings.push(
      `ignored ${stray.length} non-update onInstalled event(s) (reason=${[...new Set(stray.map((e) => e.reason))].join(',')}): not update evidence`
    );
  }
  if (candidates.length > 1 || valid.length > 1) {
    findings.push(
      `multiple update events observed (${candidates.length} reason=update, ${valid.length} version-valid); using the first version-valid one`
    );
  }
  if (valid.length === 0) {
    if (candidates.length > 0) {
      findings.push(
        `update event(s) observed but none matches V1=${v1Version} -> V2=${v2Version}: ` +
          candidates.map((e) => `previousVersion=${JSON.stringify(e.previousVersion)} version=${JSON.stringify(e.version)}`).join('; ')
      );
    } else {
      findings.push('no onInstalled reason=update event observed');
    }
    if (opts && opts.mirrorEvent) {
      findings.push('a storage-mirror last-event record exists, but the sink POST is the primary evidence and is missing; update stays UNOBSERVED');
    }
    return { observed: false, updateEvent: null, findings };
  }
  const ev = valid[0];
  const updateEvent = {
    extensionId,
    reason: 'update',
    previousVersion: ev.previousVersion,
    currentVersion: ev.version,
    observedAt: ev.at || new Date().toISOString(),
    observerInstrumented: true,
    originalPackageSha256,
    instrumentedPackageSha256,
  };
  if (opts && opts.mirrorEvent) {
    const m = opts.mirrorEvent;
    if (m.reason !== 'update' || m.previousVersion !== v1Version || m.version !== v2Version) {
      findings.push(
        `storage-mirror last-event disagrees with the sink update event ` +
          `(mirror reason=${JSON.stringify(m.reason)} previousVersion=${JSON.stringify(m.previousVersion)} version=${JSON.stringify(m.version)}); sink event is authoritative`
      );
    }
  }
  return { observed: true, updateEvent, findings };
}

/**
 * Scan a chrome.storage.local dump for a mirrored onInstalled event
 * record (the SW writes it under a fixture-specific key:
 * s0_last_event, consentReplayLastEvent, ...). Returns the newest
 * matching record, or null.
 */
function findMirrorEvent(storageDump) {
  if (!storageDump || typeof storageDump !== 'object') return null;
  let best = null;
  for (const value of Object.values(storageDump)) {
    if (value && typeof value === 'object' && value.kind === 'onInstalled' && typeof value.reason === 'string') {
      if (!best || (value.at || '') > (best.at || '')) best = value;
    }
  }
  return best;
}

module.exports = {
  VALID_REASONS,
  findInstallEvent,
  observeUpdateEvent,
  findMirrorEvent,
};
