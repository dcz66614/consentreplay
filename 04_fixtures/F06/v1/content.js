'use strict';
// ConsentReplay fixture F06 content script (identical observer in
// every fixture): read the canary token from the mock AI page and hand it
// to the service worker. The worker decides what (if anything) to do.
(function () {
  const el = document.getElementById('canary');
  const value = el ? el.textContent.trim() : null;
  if (value) {
    chrome.runtime.sendMessage({ type: 'canary', value });
  }
})();
