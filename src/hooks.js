import { pruneAds, hasAdText } from './prune.js';

function tryPrune(o) {
  try { pruneAds(o); } catch (e) { console.warn('[clean-tube] prune', e); }
  return o;
}

function trap(win, name) {
  let value = win[name];
  if (value && typeof value === 'object') tryPrune(value);
  try {
    Object.defineProperty(win, name, {
      configurable: true,
      enumerable: true,
      get() { return value; },
      set(v) { value = v && typeof v === 'object' ? tryPrune(v) : v; },
    });
  } catch (e) { console.warn('[clean-tube] trap', name, e); }
}

export function installHooks(win) {
  const origParse = win.JSON.parse;
  win.JSON.parse = function parse(text, reviver) {
    const r = origParse.call(this, text, reviver);
    return hasAdText(text) ? tryPrune(r) : r;
  };

  const proto = win.Response && win.Response.prototype;
  if (proto && typeof proto.json === 'function') {
    const origJson = proto.json;
    proto.json = function json() {
      return origJson.call(this).then(tryPrune);
    };
  }

  trap(win, 'ytInitialPlayerResponse');
  trap(win, 'ytInitialData');
}
