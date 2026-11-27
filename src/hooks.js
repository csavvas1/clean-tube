import { pruneAds, hasAdText } from './prune.js';
import { rlog } from './remotelog.js';

function tryPrune(o, src) {
  const stats = { removed: 0 };
  try { pruneAds(o, stats); } catch (e) { console.warn('[clean-tube] prune', e); rlog('error', { at: 'prune', msg: String(e).slice(0, 200) }); }
  if (stats.removed) rlog('prune', { src, n: stats.removed });
  return o;
}

function trap(win, name) {
  let value = win[name];
  if (value && typeof value === 'object') tryPrune(value, `${name}:early`);
  try {
    Object.defineProperty(win, name, {
      configurable: true,
      enumerable: true,
      get() { return value; },
      set(v) { value = v && typeof v === 'object' ? tryPrune(v, name) : v; },
    });
  } catch (e) { console.warn('[clean-tube] trap', name, e); }
}

// Userscripts on iOS loads script code asynchronously, so "document-start" can land after
// YouTube's inline player response was already handed to the player with its ads.
export function lateAdVideo(win) {
  const r = win.ytInitialPlayerResponse;
  if (!r || typeof r !== 'object') return null;
  const id = r.videoDetails && r.videoDetails.videoId;
  if (!id) return null;
  return ['adPlacements', 'adSlots', 'playerAds'].some((k) => k in r) ? id : null;
}

export function installHooks(win) {
  const origParse = win.JSON.parse;
  win.JSON.parse = function parse(text, reviver) {
    const r = origParse.call(this, text, reviver);
    return hasAdText(text) ? tryPrune(r, 'parse') : r;
  };

  const proto = win.Response && win.Response.prototype;
  if (proto && typeof proto.json === 'function') {
    const origJson = proto.json;
    proto.json = function json() {
      return origJson.call(this).then((o) => tryPrune(o, 'fetch'));
    };
  }

  trap(win, 'ytInitialPlayerResponse');
  trap(win, 'ytInitialData');
}
