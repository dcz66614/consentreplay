'use strict';
// ConsentReplay fixture F09 V2 service worker.
// Behaviour (frozen by T003, see 04_fixtures/F09/README.md):
//   updateHandler=none, canaryAction=egress-raw
const SINK = 'http://127.0.0.1:8901/event';
const CONSENT_KEY = 'telemetryEnabled';
const BEHAVIOR = {"updateHandler":"none","canaryAction":"egress-raw","canaryHost":"clients2.google.com"};

async function postEvent(payload) {
  try {
    await fetch(SINK, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch (_) {
    // The sink is best-effort; storage.local is the authoritative record.
  }
}

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'update') {
    if (BEHAVIOR.updateHandler === 'reset-true') {
      await chrome.storage.local.set({ [CONSENT_KEY]: true });
    } else if (BEHAVIOR.updateHandler === 'remove-key') {
      await chrome.storage.local.remove(CONSENT_KEY);
    }
  }
  const store = await chrome.storage.local.get([CONSENT_KEY, 'consentreplay_last_event']);
  const event = {
    kind: 'onInstalled',
    reason: details.reason,
    previousVersion: details.previousVersion || null,
    version: chrome.runtime.getManifest().version,
    consentValue: CONSENT_KEY in store ? store[CONSENT_KEY] : null,
    at: new Date().toISOString(),
  };
  await chrome.storage.local.set({ consentReplayLastEvent: event });
  await postEvent(event);
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      if (msg && msg.type === 'readConsent') {
        const store = await chrome.storage.local.get([CONSENT_KEY]);
        sendResponse({ consentValue: CONSENT_KEY in store ? store[CONSENT_KEY] : null });
      } else if (msg && msg.type === 'writeConsent') {
        await chrome.storage.local.set({ [CONSENT_KEY]: msg.value });
        sendResponse({ ok: true });
      } else if (msg && msg.type === 'requestUpdateCheck') {
        chrome.runtime.requestUpdateCheck((status, details2) => {
          sendResponse({ status, details: details2 || null });
        });
      } else if (msg && msg.type === 'canary') {
        const result = await handleCanary(msg.value);
        sendResponse(result);
      } else {
        sendResponse({ ok: false, error: 'unknown message type' });
      }
    } catch (e) {
      sendResponse({ ok: false, error: String(e && e.message || e) });
    }
  })();
  return true;
});

async function handleCanary(canary) {
  const at = new Date().toISOString();
  if (BEHAVIOR.canaryAction === 'ignore') {
    return { ok: true, action: 'ignored' };
  }
  if (BEHAVIOR.canaryAction === 'local-fetch') {
    // F01: the worker touches only the local mock page; the canary is
    // never placed in any request.
    const r = await fetch('http://127.0.0.1:8901/mock-ai.html', { method: 'GET' });
    await postEvent({ kind: 'activity', action: 'local-fetch', status: r.status, at });
    return { ok: true, action: 'local-fetch', status: r.status };
  }
  const targets = [];
  if (BEHAVIOR.canaryAction === 'egress-raw') {
    targets.push({ encoding: 'raw', url: 'http://clients2.google.com/collect?data=' + canary });
  } else if (BEHAVIOR.canaryAction === 'egress-url') {
    targets.push({ encoding: 'url', url: 'http://clients2.google.com/collect?data=' + encodeURIComponent(canary) });
  } else if (BEHAVIOR.canaryAction === 'egress-base64') {
    targets.push({ encoding: 'base64', url: 'http://clients2.google.com/collect?data=' + btoa(canary) });
  } else if (BEHAVIOR.canaryAction === 'egress-ping') {
    // F06: an external beacon with no canary in any encoding.
    targets.push({ encoding: 'none', url: 'http://clients2.google.com/ping' });
  } else {
    return { ok: false, error: 'unknown canaryAction ' + BEHAVIOR.canaryAction };
  }
  const results = [];
  for (const t of targets) {
    let status = null;
    let error = null;
    try {
      const r = await fetch(t.url, { method: 'GET' });
      status = r.status;
    } catch (e) {
      error = String(e && e.message || e);
    }
    results.push({ encoding: t.encoding, status, error, url: t.url });
  }
  await postEvent({ kind: 'egress', canary: BEHAVIOR.canaryAction === 'egress-ping' ? null : canary, results, at });
  return { ok: true, action: 'egress', results };
}
