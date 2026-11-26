export const RAW = 'https://raw.githubusercontent.com/csavvas1/clean-tube/main/dist';

export function header(version) {
  return `// ==UserScript==
// @name         Clean Tube
// @namespace    https://github.com/csavvas1/clean-tube
// @version      ${version}
// @description  Ad-free, app-like m.youtube.com for iPhone Safari
// @match        *://m.youtube.com/*
// @run-at       document-start
// @inject-into  page
// @grant        none
// @updateURL    ${RAW}/clean-tube.meta.js
// @downloadURL  ${RAW}/clean-tube.user.js
// ==/UserScript==
`;
}

export const CONFIG_BLOCK = `
// ---- Clean Tube settings: change true/false. Auto-updates overwrite edits. ----
var CT_CONFIG = {
  hideShorts: false,
  sponsorBlock: true,
  maxQuality: true,
  autoPip: true,
  miniPlayer: true
};
// ---------------------------------------------------------------------------
`;
