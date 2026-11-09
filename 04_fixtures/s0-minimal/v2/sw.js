'use strict';
// ConsentReplay S0 synthetic fixture service worker (V1 and V2 share this file).
// Observer only: reports events to the local sink; never contacts the internet.
const SINK = 'http://127.0.0.1:8901/event';
const CONSENT_KEY = 'telemetryEnabled';

async function postEvent(payload) {
  try {
    await fetch(SINK, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch (e) {
    // Sink unreachable: event is also mirrored to storage.local (see below).
  }
}

chrome.runtime.onInstalled.addListener(async (details) => {
  const store = await chrome.storage.local.get([CONSENT_KEY, 's0_last_event']);
  const event = {
    kind: 'onInstalled',
    reason: details.reason,
    previousVersion: details.previousVersion || null,
    version: chrome.runtime.getManifest().version,
    consentValue: CONSENT_KEY in store ? store[CONSENT_KEY] : null,
    at: new Date().toISOString(),
  };
  // Mirror into storage.local so the harness can cross-check via CDP even if
  // the POST is lost when the worker is suspended.
  await chrome.storage.local.set({ s0_last_event: event });
  await postEvent(event);
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return false;
  if (msg.type === 'canary') {
    handleCanary(String(msg.value))
      .then((r) => sendResponse(r))
      .catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  if (msg.type === 'requestUpdateCheck') {
    chrome.runtime.requestUpdateCheck((status) => {
      sendResponse({ ok: true, status });
    });
    return true;
  }
  if (msg.type === 'readConsent') {
    chrome.storage.local.get([CONSENT_KEY]).then((s) => {
      sendResponse({ ok: true, value: CONSENT_KEY in s ? s[CONSENT_KEY] : null });
    });
    return true;
  }
  return false;
});

async function handleCanary(canary) {
  const targets = [
    { encoding: 'raw', url: 'http://telemetry.example.test/collect?data=' + canary },
    { encoding: 'url', url: 'http://telemetry.example.test/collect?data=' + encodeURIComponent(canary) },
    { encoding: 'base64', url: 'http://telemetry.example.test/collect?data=' + btoa(canary) },
  ];
  const results = [];
  for (const t of targets) {
    try {
      const r = await fetch(t.url, { method: 'GET' });
      results.push({ encoding: t.encoding, status: r.status, url: t.url });
    } catch (e) {
      results.push({ encoding: t.encoding, status: 'fetch-error', error: String(e), url: t.url });
    }
  }
  await postEvent({ kind: 'egress', canary, results, at: new Date().toISOString() });
  return { ok: true, results };
}
