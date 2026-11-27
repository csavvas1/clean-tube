import { rlog } from './remotelog.js';

export function safe(name, fn) {
  try { return fn(); } catch (e) {
    console.warn('[clean-tube]', name, e);
    rlog('error', { at: name, msg: String(e && e.message || e).slice(0, 200) });
  }
}

export function onReady(fn) {
  if (document.readyState !== 'loading') fn();
  else document.addEventListener('DOMContentLoaded', fn, { once: true });
}

export function el(tag, attrs = {}, text) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text != null) n.textContent = text;
  return n;
}

export function addStyle(css, id) {
  let s = id && document.getElementById(id);
  if (!s) {
    s = document.createElement('style');
    if (id) s.id = id;
    (document.head || document.documentElement).appendChild(s);
  }
  s.textContent = css;
  return s;
}

export function findVideo() {
  return document.querySelector('#player-container-id video') || document.querySelector('video');
}

export function player() {
  return document.getElementById('movie_player');
}

export function currentVideoId(loc = location) {
  if (loc.pathname !== '/watch') return null;
  return new URLSearchParams(loc.search).get('v');
}

export function waitFor(fn, timeout = 10000, interval = 250) {
  return new Promise((resolve) => {
    const start = Date.now();
    const tick = () => {
      let v = null;
      try { v = fn(); } catch { v = null; }
      if (v) return resolve(v);
      if (Date.now() - start >= timeout) return resolve(null);
      setTimeout(tick, interval);
    };
    tick();
  });
}
