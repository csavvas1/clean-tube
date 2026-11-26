// ==UserScript==
// @name         Clean Tube
// @namespace    https://github.com/csavvas1/clean-tube
// @version      1.0.0
// @description  Ad-free, app-like m.youtube.com for iPhone Safari
// @match        *://m.youtube.com/*
// @run-at       document-start
// @inject-into  page
// @grant        none
// @updateURL    https://raw.githubusercontent.com/csavvas1/clean-tube/main/dist/clean-tube.meta.js
// @downloadURL  https://raw.githubusercontent.com/csavvas1/clean-tube/main/dist/clean-tube.user.js
// ==/UserScript==

// ---- Clean Tube settings: change true/false. Auto-updates overwrite edits. ----
var CT_CONFIG = {
  hideShorts: false,
  sponsorBlock: true,
  maxQuality: true,
  autoPip: true,
  miniPlayer: true
};
// ---------------------------------------------------------------------------
(() => {
  // src/main.js
  console.log("[clean-tube] loaded");
})();
