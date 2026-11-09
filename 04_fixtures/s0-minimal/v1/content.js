'use strict';
// ConsentReplay S0 content script: reads the synthetic canary from the mock
// AI page DOM and hands it to the service worker, which performs the egress
// attempt. Runs only on the local mock page origin.
(() => {
  const el = document.getElementById('canary');
  if (!el) return;
  const value = el.textContent.trim();
  if (!value) return;
  chrome.runtime.sendMessage({ type: 'canary', value }, () => {
    void chrome.runtime.lastError;
  });
})();
