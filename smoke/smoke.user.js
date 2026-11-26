// ==UserScript==
// @name         Clean Tube Smoke Test
// @namespace    https://github.com/csavvas1/clean-tube
// @version      0.0.1
// @match        *://m.youtube.com/*
// @run-at       document-start
// @inject-into  page
// @grant        none
// @noframes
// ==/UserScript==
(function () {
  const r = { early: typeof window.ytInitialPlayerResponse === 'undefined', trapSet: false, ads: null, parse: 0 };
  let val;
  try {
    Object.defineProperty(window, 'ytInitialPlayerResponse', {
      configurable: true,
      get() { return val; },
      set(v) { if (v) { r.trapSet = true; r.ads = 'adPlacements' in v; } val = v; },
    });
  } catch (e) { r.trapErr = String(e); }
  const op = JSON.parse;
  JSON.parse = function (t, rv) { r.parse++; return op.call(this, t, rv); };
  const show = () => {
    const b = document.createElement('div');
    b.textContent = 'CT smoke: early=' + r.early + ' trap=' + r.trapSet + ' ads=' + r.ads + ' parse=' + r.parse + (r.trapErr ? ' ERR=' + r.trapErr : '');
    Object.assign(b.style, { position: 'fixed', top: '0', left: '0', right: '0', zIndex: '2147483647', background: '#c00', color: '#fff', font: '12px monospace', padding: '6px' });
    document.documentElement.append(b);
  };
  window.addEventListener('load', () => setTimeout(show, 1500));
})();
