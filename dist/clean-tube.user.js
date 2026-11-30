// ==UserScript==
// @name         Clean Tube
// @namespace    https://github.com/csavvas1/clean-tube
// @version      1.4.7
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
  // src/config.js
  var DEFAULTS = Object.freeze({
    hideShorts: false,
    sponsorBlock: true,
    maxQuality: true,
    autoPip: true,
    miniPlayer: true
  });
  function loadConfig(raw) {
    const out = { ...DEFAULTS };
    if (raw && typeof raw === "object") {
      for (const k of Object.keys(DEFAULTS)) {
        if (typeof raw[k] === "boolean") out[k] = raw[k];
      }
    }
    return out;
  }

  // src/remotelog.js
  var LOG_URL = "https://clean-tube-bab8e-default-rtdb.europe-west1.firebasedatabase.app";
  var FLUSH_MS = 4e3;
  var MAX_EVENTS = 400;
  function dayKey(d = /* @__PURE__ */ new Date()) {
    return d.toISOString().slice(0, 10);
  }
  function createRemoteLog({ fetch: fetch2, url, now = Date.now, rand = Math.random }) {
    const sid = rand().toString(36).slice(2, 10);
    const t0 = now();
    const queue = [];
    let seq = 0;
    let timer2 = null;
    function flush() {
      if (timer2) {
        clearTimeout(timer2);
        timer2 = null;
      }
      if (!queue.length) return;
      const body = JSON.stringify({ s: sid, at: { ".sv": "timestamp" }, e: queue.splice(0) });
      try {
        const r = fetch2(`${url}/logs/${dayKey(new Date(now()))}.json`, {
          method: "POST",
          body,
          keepalive: true,
          credentials: "omit"
        });
        if (r && typeof r.catch === "function") r.catch(() => {
        });
      } catch {
      }
    }
    function log(ev, data) {
      if (seq >= MAX_EVENTS) return;
      const e = { n: seq++, ms: now() - t0, ev };
      if (data !== void 0) e.d = data;
      queue.push(e);
      if (!timer2) timer2 = setTimeout(flush, FLUSH_MS);
    }
    return { sid, log, flush };
  }
  var active = null;
  function startRemoteLog(win, meta) {
    if (active || !LOG_URL || typeof win.fetch !== "function") return;
    const f = win.fetch.bind(win);
    active = createRemoteLog({ fetch: f, url: LOG_URL });
    active.log("boot", meta);
    win.addEventListener("pagehide", active.flush);
    const desc = win.Document && Object.getOwnPropertyDescriptor(win.Document.prototype, "hidden");
    const doc = win.document;
    win.addEventListener("visibilitychange", () => {
      const hidden = desc && desc.get ? desc.get.call(doc) : doc.hidden;
      if (hidden) active.flush();
    }, true);
  }
  function rlog(ev, data) {
    if (active) active.log(ev, data);
  }
  function rflush() {
    if (active) active.flush();
  }
  function pathTag(href, origin) {
    if (!href || typeof href !== "string") return null;
    let u;
    try {
      u = new URL(href, origin);
    } catch {
      return null;
    }
    if (!/^https?:$/.test(u.protocol)) return u.protocol;
    if (u.origin !== origin) return u.host;
    const seg = u.pathname.split("/")[1] || "";
    return `/${seg.startsWith("@") ? "@" : seg}`;
  }
  function watchOpens(win, where, log) {
    const origin = win.location.origin;
    if (typeof win.open === "function") {
      const open = win.open;
      win.open = function(url, target, ...rest) {
        log("open", { to: pathTag(url == null ? "" : String(url), origin), tgt: target || null, in: where });
        return open.call(this, url, target, ...rest);
      };
    }
    win.document.addEventListener("click", (e) => {
      const a = e.target && typeof e.target.closest === "function" ? e.target.closest("a[href]") : null;
      if (!a || !a.target || a.target === "_self") return;
      log("blank-link", { to: pathTag(a.getAttribute("href"), origin), tgt: a.target, in: where });
    }, true);
  }

  // src/util.js
  function safe(name, fn) {
    try {
      return fn();
    } catch (e) {
      console.warn("[clean-tube]", name, e);
      rlog("error", { at: name, msg: String(e && e.message || e).slice(0, 200) });
    }
  }
  function onReady(fn) {
    if (document.readyState !== "loading") fn();
    else document.addEventListener("DOMContentLoaded", fn, { once: true });
  }
  function el(tag, attrs = {}, text) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (text != null) n.textContent = text;
    return n;
  }
  function addStyle(css, id) {
    let s = id && document.getElementById(id);
    if (!s) {
      s = document.createElement("style");
      if (id) s.id = id;
      (document.head || document.documentElement).appendChild(s);
    }
    s.textContent = css;
    return s;
  }
  function findVideo() {
    return document.querySelector("#player-container-id video") || document.querySelector("video");
  }
  function player() {
    return document.getElementById("movie_player");
  }
  function currentVideoId(loc = location) {
    if (loc.pathname !== "/watch") return null;
    return new URLSearchParams(loc.search).get("v");
  }
  function waitFor(fn, timeout = 1e4, interval = 250) {
    return new Promise((resolve) => {
      const start = Date.now();
      const tick = () => {
        let v = null;
        try {
          v = fn();
        } catch {
          v = null;
        }
        if (v) return resolve(v);
        if (Date.now() - start >= timeout) return resolve(null);
        setTimeout(tick, interval);
      };
      tick();
    });
  }

  // src/prune.js
  var AD_KEYS = ["adPlacements", "adSlots", "playerAds", "adBreakHeartbeatParams"];
  var AD_RENDERERS = /* @__PURE__ */ new Set([
    "adSlotRenderer",
    "promotedSparklesWebRenderer",
    "promotedVideoRenderer",
    "compactPromotedVideoRenderer",
    "youThereRenderer"
  ]);
  var AD_TEXT = new RegExp('"(' + [...AD_KEYS, ...AD_RENDERERS].join("|") + ')"');
  function hasAdText(str) {
    return typeof str === "string" && AD_TEXT.test(str);
  }
  function hasAdRenderer(o) {
    if (!o || typeof o !== "object") return false;
    for (const k of Object.keys(o)) if (AD_RENDERERS.has(k)) return true;
    return false;
  }
  function isAdItem(x) {
    if (!x || typeof x !== "object" || Array.isArray(x)) return false;
    return hasAdRenderer(x) || hasAdRenderer(x.richItemRenderer && x.richItemRenderer.content);
  }
  function pruneAds(root, stats) {
    if (!root || typeof root !== "object") return root;
    const seen = /* @__PURE__ */ new WeakSet();
    const stack = [root];
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== "object" || seen.has(node)) continue;
      seen.add(node);
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) {
          if (isAdItem(node[i])) {
            node.splice(i, 1);
            if (stats) stats.removed++;
          } else if (node[i] && typeof node[i] === "object") stack.push(node[i]);
        }
      } else {
        for (const k of AD_KEYS) if (k in node) {
          delete node[k];
          if (stats) stats.removed++;
        }
        for (const k of Object.keys(node)) {
          const v = node[k];
          if (v && typeof v === "object") stack.push(v);
        }
      }
    }
    return root;
  }

  // src/hooks.js
  function tryPrune(o, src) {
    const stats = { removed: 0 };
    try {
      pruneAds(o, stats);
    } catch (e) {
      console.warn("[clean-tube] prune", e);
      rlog("error", { at: "prune", msg: String(e).slice(0, 200) });
    }
    if (stats.removed) rlog("prune", { src, n: stats.removed });
    return o;
  }
  function trap(win, name) {
    let value = win[name];
    if (value && typeof value === "object") tryPrune(value, `${name}:early`);
    try {
      Object.defineProperty(win, name, {
        configurable: true,
        enumerable: true,
        get() {
          return value;
        },
        set(v) {
          value = v && typeof v === "object" ? tryPrune(v, name) : v;
        }
      });
    } catch (e) {
      console.warn("[clean-tube] trap", name, e);
    }
  }
  function lateAdVideo(win) {
    const r = win.ytInitialPlayerResponse;
    if (!r || typeof r !== "object") return null;
    const id = r.videoDetails && r.videoDetails.videoId;
    if (!id) return null;
    return ["adPlacements", "adSlots", "playerAds"].some((k) => k in r) ? id : null;
  }
  function installHooks(win) {
    const origParse = win.JSON.parse;
    win.JSON.parse = function parse(text, reviver) {
      const r = origParse.call(this, text, reviver);
      return hasAdText(text) ? tryPrune(r, "parse") : r;
    };
    const proto = win.Response && win.Response.prototype;
    if (proto && typeof proto.json === "function") {
      const origJson = proto.json;
      proto.json = function json() {
        return origJson.call(this).then((o) => tryPrune(o, "fetch"));
      };
    }
    trap(win, "ytInitialPlayerResponse");
    trap(win, "ytInitialData");
  }

  // src/background.js
  var realHiddenAt = 0;
  var lastUserAt = 0;
  var USER_MS = 1e3;
  var HIDDEN_MS = 2e3;
  function markUserPause() {
    lastUserAt = Date.now();
  }
  function shouldResume({ ended, now, lastUserAt: user, hidden, hiddenAt }) {
    if (ended || now - user < USER_MS) return false;
    return hidden || now - hiddenAt < HIDDEN_MS;
  }
  var PENDING_MS = 4e3;
  function resumeOnHide({ paused, ended, pausedAt, now, lastUserAt: user }) {
    if (!paused || ended) return false;
    return now - pausedAt < PENDING_MS && pausedAt - user >= USER_MS;
  }
  var FS_REPEAT_MS = 1e4;
  var FS_PROBE_MS = 250;
  function fsLockResume({ paused, ended, raf, focus, pausedAt, lastUserAt: user, lastAutoAt = 0 }) {
    if (!paused || ended || pausedAt - lastAutoAt < FS_REPEAT_MS) return false;
    return raf === 0 && focus === false && pausedAt - user >= USER_MS;
  }
  function lockBlur({ pausedAt, blurAt }) {
    const d = blurAt - pausedAt;
    return d >= -500 && d <= 700;
  }
  function installKeepAlive(win) {
    win.setInterval(() => {
      win._lact = Date.now();
    }, 3e4);
  }
  var YOU_THERE_RENDERERS = "ytm-you-there-renderer, yt-you-there-renderer";
  var YOU_THERE_DIALOGS = '[role="dialog"], dialog, ytm-dialog, tp-yt-paper-dialog, bottom-sheet-container';
  var YOU_THERE_TEXT = /continue watching|still watching/i;
  function youThereButton(root) {
    const last = (n) => {
      const b = n.querySelectorAll("button");
      return b.length ? b[b.length - 1] : null;
    };
    for (const n of root.querySelectorAll(YOU_THERE_RENDERERS)) {
      const b = last(n);
      if (b) return b;
    }
    for (const n of root.querySelectorAll(YOU_THERE_DIALOGS)) {
      if (YOU_THERE_TEXT.test(n.textContent || "")) {
        const b = last(n);
        if (b) return b;
      }
    }
    return null;
  }
  function installVisibilityOverride(win) {
    const doc = win.document;
    const desc = Object.getOwnPropertyDescriptor(win.Document.prototype, "hidden");
    const realHidden = () => desc && desc.get ? desc.get.call(doc) : false;
    const force = (name, value) => {
      try {
        Object.defineProperty(doc, name, { configurable: true, get: () => value });
      } catch (e) {
      }
    };
    force("hidden", false);
    force("webkitHidden", false);
    force("visibilityState", "visible");
    force("webkitVisibilityState", "visible");
    try {
      doc.hasFocus = () => true;
    } catch (e) {
    }
    let interrupted = null;
    let pending = null;
    const resume = (v, why) => {
      if (!v.paused || v.ended) return;
      const done = (d) => {
        rlog("bg-play", { why, h: realHidden(), ...d });
        rflush();
      };
      v.play().then(() => done({ ok: true }), (e) => done({ ok: false, err: e && e.name }));
    };
    const check = (v) => shouldResume({
      ended: v.ended,
      now: Date.now(),
      lastUserAt,
      hidden: realHidden(),
      hiddenAt: realHiddenAt
    });
    const ago = (t) => Math.min(99999, Date.now() - t);
    const state = (v) => ({ h: realHidden(), hid: ago(realHiddenAt), usr: ago(lastUserAt), pm: v.webkitPresentationMode || null });
    const focusFn = win.Document.prototype.hasFocus;
    const realFocus = () => typeof focusFn === "function" ? focusFn.call(doc) : null;
    let blurAt = 0;
    let probed = null;
    let lastAutoAt = 0;
    let fsPending = null;
    const probe2 = (v) => {
      const at = Date.now();
      probed = { v, at };
      let raf = 0;
      let done = false;
      const tick = () => {
        raf++;
        if (Date.now() - at < FS_PROBE_MS) win.requestAnimationFrame(tick);
      };
      win.requestAnimationFrame(tick);
      const decide = (early) => {
        if (done) return;
        done = true;
        fsPending = null;
        const focus = realFocus();
        const go = fsLockResume({ paused: v.paused, ended: v.ended, raf: early ? 0 : raf, focus, pausedAt: at, lastUserAt, lastAutoAt });
        rlog("fs-probe", { raf, early, blur: blurAt >= at - 1e3 ? blurAt - at : null, focus, paused: v.paused, pm: v.webkitPresentationMode || null, act: go ? "resume" : "keep" });
        if (go) {
          lastAutoAt = Date.now();
          interrupted = v;
          resume(v, early ? "fslock-blur" : "fslock");
        }
        rflush();
      };
      fsPending = { at, decide };
      if (lockBlur({ pausedAt: at, blurAt })) win.setTimeout(() => decide(true), 0);
      win.setTimeout(() => decide(false), FS_PROBE_MS);
    };
    const life = (e) => {
      rlog("life", { t: e.type, h: realHidden(), focus: realFocus() });
      rflush();
    };
    win.addEventListener("pagehide", life, true);
    win.addEventListener("pageshow", life, true);
    win.addEventListener("focus", (e) => {
      if (e.target === win) life(e);
    }, true);
    doc.addEventListener("freeze", life, true);
    doc.addEventListener("resume", life, true);
    const swallow = (e) => {
      if (e.type === "blur" && e.target === win) {
        blurAt = Date.now();
        life(e);
        if (fsPending && lockBlur({ pausedAt: fsPending.at, blurAt })) fsPending.decide(true);
      }
      if (e.type !== "blur") {
        rlog("vis", { h: realHidden(), ip: interrupted ? interrupted.paused : null });
        if (realHidden()) {
          realHiddenAt = Date.now();
          const p = pending;
          pending = null;
          if (p) {
            const go = resumeOnHide({ paused: p.v.paused, ended: p.v.ended, pausedAt: p.at, now: realHiddenAt, lastUserAt });
            rlog("bg-hide", { ago: ago(p.at), usr: ago(lastUserAt), paused: p.v.paused, pm: p.v.webkitPresentationMode || null, act: go ? "resume" : "keep" });
            if (go) {
              interrupted = p.v;
              resume(p.v, "hidden");
            }
          }
          rflush();
        } else if (interrupted) {
          const v = interrupted;
          interrupted = null;
          if (Date.now() - lastUserAt >= USER_MS) resume(v, "return");
        }
      }
      if (e.type === "blur" && e.target !== win) return;
      e.stopImmediatePropagation();
    };
    for (const t of ["visibilitychange", "webkitvisibilitychange", "blur"]) {
      win.addEventListener(t, swallow, true);
    }
    for (const t of ["touchend", "click", "keydown"]) {
      doc.addEventListener(t, (e) => {
        if (e.isTrusted) lastUserAt = Date.now();
      }, true);
    }
    for (const t of ["play", "playing"]) {
      doc.addEventListener(t, (e) => {
        if (!e.target || e.target.tagName !== "VIDEO") return;
        if (realHidden()) {
          rlog("bg-ev", { t, hid: ago(realHiddenAt) });
          rflush();
        }
        if (t === "play" && probed && probed.v === e.target) {
          rlog("replay", { after: ago(probed.at), usr: ago(lastUserAt), focus: realFocus(), pm: e.target.webkitPresentationMode || null });
          rflush();
          probed = null;
        }
      }, true);
    }
    doc.addEventListener("pause", (e) => {
      const v = e.target;
      if (!v || v.tagName !== "VIDEO") return;
      if (check(v)) {
        rlog("bg-pause", { ...state(v), act: "resume" });
        interrupted = v;
        resume(v, "pause");
      } else if (!v.ended && Date.now() - lastUserAt >= USER_MS) {
        rlog("bg-pause", { ...state(v), act: "later" });
        pending = { v, at: Date.now() };
        if (v.webkitPresentationMode === "fullscreen") probe2(v);
        setTimeout(() => {
          if (check(v)) {
            rlog("bg-pause2", { ...state(v), act: "resume" });
            interrupted = v;
            resume(v, "later");
            return;
          }
          rlog("bg-pause2", { ...state(v), act: "keep" });
          const yes = youThereButton(doc);
          if (yes) {
            yes.click();
            resume(v, "youthere");
            rlog("youthere");
          }
        }, 500);
      } else {
        rlog("bg-pause", { ...state(v), act: v.ended ? "ended" : "user" });
      }
    }, true);
  }
  var claimed = /* @__PURE__ */ new WeakMap();
  function claimActions(ms, handlers2) {
    let c = claimed.get(ms);
    if (!c) {
      const orig = ms.setActionHandler.bind(ms);
      const own = /* @__PURE__ */ new Map();
      ms.setActionHandler = (a, fn) => orig(a, own.has(a) ? own.get(a) : fn);
      c = { orig, own };
      claimed.set(ms, c);
    }
    for (const [a, fn] of Object.entries(handlers2)) {
      try {
        c.orig(a, fn);
        c.own.set(a, fn);
      } catch (e) {
      }
    }
  }
  var RESTART_S = 3;
  function autoplayId(data) {
    const r = data && data.contents && data.contents.singleColumnWatchNextResults;
    const sets = r && r.autoplay && r.autoplay.autoplay && r.autoplay.autoplay.sets;
    const ep = Array.isArray(sets) && sets[0] && sets[0].autoplayVideo && sets[0].autoplayVideo.watchEndpoint;
    return ep && ep.videoId || null;
  }
  function goNext(p, doc) {
    const list = p && typeof p.getPlaylist === "function" ? p.getPlaylist() : null;
    if (list && list.length && typeof p.nextVideo === "function") {
      p.nextVideo();
      return;
    }
    const w = doc.querySelector("ytm-watch");
    const id = autoplayId(w && w.data);
    const app = doc.querySelector("ytm-app");
    if (!id || !app) return;
    const a = doc.createElement("a");
    a.href = `/watch?v=${id}`;
    app.appendChild(a);
    a.click();
    a.remove();
  }
  function goPrevious(p, v) {
    const index = p && typeof p.getPlaylistIndex === "function" ? p.getPlaylistIndex() : -1;
    if (v.currentTime <= RESTART_S && index > 0 && typeof p.previousVideo === "function") p.previousVideo();
    else v.currentTime = 0;
  }
  function setupMediaSession(video, videoId) {
    const ms = navigator.mediaSession;
    if (!ms || !video) return;
    const p = player();
    const data = p && p.getVideoData && p.getVideoData() || {};
    ms.metadata = new MediaMetadata({
      title: data.title || document.title.replace(/ - YouTube$/, ""),
      artist: data.author || "",
      artwork: [{ src: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`, sizes: "480x360", type: "image/jpeg" }]
    });
    const v = () => findVideo() || video;
    claimActions(ms, {
      play: () => v().play(),
      pause: () => {
        markUserPause();
        v().pause();
      },
      seekbackward: (d) => {
        const x = v();
        x.currentTime = Math.max(0, x.currentTime - (d && d.seekOffset || 10));
      },
      seekforward: (d) => {
        const x = v();
        x.currentTime = Math.min(x.duration || Infinity, x.currentTime + (d && d.seekOffset || 10));
      },
      seekto: (d) => {
        if (d && typeof d.seekTime === "number") v().currentTime = d.seekTime;
      },
      nexttrack: () => goNext(player(), document),
      previoustrack: () => goPrevious(player(), v())
    });
  }

  // src/debug.js
  var KEY = "ct-debug";
  var MAX = 16;
  var on = null;
  var box = null;
  var lines = [];
  function parseDebugFlag(search, stored) {
    const q = new URLSearchParams(search).get("ctdebug");
    if (q === "1") return { on: true, store: "set" };
    if (q === "0") return { on: false, store: "clear" };
    return { on: stored === "1", store: null };
  }
  function debugEnabled() {
    if (on !== null) return on;
    try {
      const r = parseDebugFlag(location.search, localStorage.getItem(KEY));
      if (r.store === "set") localStorage.setItem(KEY, "1");
      else if (r.store === "clear") localStorage.removeItem(KEY);
      on = r.on;
    } catch {
      on = false;
    }
    return on;
  }
  function describe(n) {
    if (!n || !n.tagName) return String(n);
    const id = n.id ? `#${n.id}` : "";
    const cls = typeof n.className === "string" && n.className ? `.${n.className.trim().split(/\s+/)[0]}` : "";
    return `${n.tagName.toLowerCase()}${id}${cls}`;
  }
  function showBadge(text) {
    if (!document.body) return;
    const old = document.getElementById("ct-badge");
    if (old) old.remove();
    const b = document.createElement("div");
    b.id = "ct-badge";
    b.textContent = text;
    b.style.cssText = "position:fixed;top:calc(env(safe-area-inset-top) + 6px);left:50%;transform:translateX(-50%);z-index:2147483647;pointer-events:none;background:rgba(0,0,0,.7);color:#fff;font:600 11px/1 -apple-system,system-ui,sans-serif;padding:5px 9px;border-radius:10px;";
    document.body.appendChild(b);
    setTimeout(() => b.remove(), 2500);
  }
  function render() {
    if (box && !box.isConnected) box = null;
    if (!box) {
      if (!document.body) return;
      box = document.createElement("div");
      box.id = "ct-debug";
      box.style.cssText = "position:fixed;left:0;right:0;bottom:100px;z-index:2147483647;pointer-events:none;background:rgba(0,0,0,.75);color:#0f0;font:10px/1.25 ui-monospace,Menlo,monospace;white-space:pre-wrap;padding:4px;max-height:40vh;overflow:hidden;";
      document.body.appendChild(box);
    }
    box.textContent = lines.join("\n");
  }
  function dbg(...parts) {
    if (!debugEnabled()) return;
    const t = /* @__PURE__ */ new Date();
    const ts = `${t.getSeconds().toString().padStart(2, "0")}.${t.getMilliseconds().toString().padStart(3, "0")}`;
    lines.push(`${ts} ${parts.join(" ")}`);
    if (lines.length > MAX) lines.shift();
    try {
      render();
    } catch {
    }
  }
  function flushDebug() {
    if (lines.length) try {
      render();
    } catch {
    }
  }
  function installTouchProbe(doc) {
    if (!debugEnabled()) return;
    doc.addEventListener("touchstart", (e) => {
      const host = doc.getElementById("player-container-id");
      const t = e.target;
      dbg("doc-start", describe(t), host ? host.contains(t) ? "IN-player" : "OUT-player" : "NO-host", `n=${e.touches.length}`);
    }, { passive: true, capture: true });
    doc.addEventListener("touchcancel", () => dbg("doc-CANCEL"), { passive: true, capture: true });
  }

  // src/adskip.js
  var SKIP_SELECTORS = [
    ".ytp-ad-skip-button",
    ".ytp-ad-skip-button-modern",
    ".ytp-skip-ad-button",
    ".ytp-ad-skip-button-container button"
  ].join(",");
  var AD_UI = ".ytp-ad-progress,.ytp-ad-skip-button-container,.ytp-skip-ad-button,.ytp-ad-player-overlay,.ytp-ad-text";
  var AD_RATE = 16;
  function visible(n) {
    return !!n && (n.offsetWidth > 0 || n.offsetHeight > 0 || n.getClientRects().length > 0);
  }
  function adClassShowing(classList) {
    return !!classList && (classList.contains("ad-showing") || classList.contains("ad-interrupting"));
  }
  function adSignals(p) {
    const s = [];
    if (adClassShowing(p.classList)) s.push("class");
    for (const n of p.querySelectorAll(AD_UI)) if (visible(n)) {
      s.push("ui");
      break;
    }
    return s;
  }
  function snapshot(p, v) {
    const out = { cls: (typeof p.className === "string" ? p.className : "").split(/\s+/).filter((c) => c && !/^ytp-(autohide|hide-info|small-mode|touch-mode)/.test(c)).slice(0, 25).join(" ") };
    const adish = /* @__PURE__ */ new Set();
    for (const n of p.querySelectorAll('[class*="ad"]')) {
      for (const c of n.classList) if (/(^|-)ad(-|$)/.test(c)) adish.add(c);
      if (adish.size > 15) break;
    }
    out.adEls = [...adish].join(" ");
    if (v) out.v = { dur: Math.round(v.duration || 0), t: Math.round(v.currentTime || 0), muted: v.muted, rate: v.playbackRate };
    try {
      const d = p.getVideoData && p.getVideoData();
      if (d) out.vidMatch = d.video_id === currentVideoId();
    } catch {
    }
    return out;
  }
  var timer = null;
  function startAdSkip() {
    if (timer) return;
    let saved = null;
    const restore = () => {
      if (!saved) return;
      saved.el.muted = saved.muted;
      try {
        saved.el.playbackRate = saved.rate;
      } catch (e) {
      }
      rlog("ad-end", { ms: Date.now() - saved.since, skipped: !!saved.clicked });
      saved = null;
    };
    timer = setInterval(() => {
      const p = player();
      const v = findVideo();
      if (saved && saved.el !== v) restore();
      if (!p || !v) return;
      const sig = adSignals(p);
      if (sig.length) {
        if (!saved) {
          saved = { el: v, muted: v.muted, rate: v.playbackRate, since: Date.now() };
          dbg("ad-showing", sig.join("+"), `dur=${v.duration}`, `t=${v.currentTime}`);
          rlog("ad-start", { sig, ...snapshot(p, v) });
        }
        v.muted = true;
        if (v.playbackRate !== AD_RATE) {
          try {
            v.playbackRate = AD_RATE;
          } catch (e) {
          }
          if (!saved.logged) {
            saved.logged = true;
            dbg("ad-rate", v.playbackRate);
            rlog("ad-rate", v.playbackRate);
          }
        }
        const btn = p.querySelector(SKIP_SELECTORS);
        if (btn) {
          dbg("ad-skip-click");
          if (!saved.clicked) rlog("ad-skip-click");
          saved.clicked = true;
          btn.click();
        }
      } else {
        restore();
      }
    }, 300);
  }

  // src/pip.js
  var PIP = "picture-in-picture";
  var inPip = (v) => !!v && v.webkitPresentationMode === PIP;
  var SWALLOW = /* @__PURE__ */ new Set(["webkitpresentationmodechanged", "webkitendfullscreen", "enterpictureinpicture"]);
  var guarded = /* @__PURE__ */ new WeakSet();
  function apply(video, auto) {
    video.removeAttribute("disablepictureinpicture");
    video.disablePictureInPicture = false;
    if (auto) {
      video.setAttribute("autopictureinpicture", "");
      video.autoPictureInPicture = true;
    }
    video.setAttribute("playsinline", "");
  }
  function pipState(v) {
    return `pmode=${v.webkitPresentationMode} disable=${v.hasAttribute("disablepictureinpicture")} auto=${v.hasAttribute("autopictureinpicture")}`;
  }
  function logPresentation(video) {
    if (!debugEnabled()) return;
    for (const t of ["webkitpresentationmodechanged", "webkitbeginfullscreen", "webkitendfullscreen", "enterpictureinpicture", "leavepictureinpicture", "pause"]) {
      video.addEventListener(t, () => dbg(t, pipState(video)));
    }
    for (const t of ["fullscreenchange", "webkitfullscreenchange"]) {
      document.addEventListener(t, () => dbg(t, describe(document.fullscreenElement || document.webkitFullscreenElement)));
    }
  }
  function enablePip(video, auto) {
    if (!video) return;
    apply(video, auto);
    if (guarded.has(video)) return;
    guarded.add(video);
    logPresentation(video);
    if (typeof MutationObserver === "undefined") return;
    new MutationObserver(() => {
      if (video.hasAttribute("disablepictureinpicture") || auto && !video.hasAttribute("autopictureinpicture")) {
        dbg("pip-reapply");
        apply(video, auto);
      }
    }).observe(video, { attributes: true, attributeFilter: ["disablepictureinpicture", "autopictureinpicture"] });
  }
  function nativeFullscreenTarget(node) {
    if (!node) return null;
    const v = node.tagName === "VIDEO" ? node : node.querySelector ? node.querySelector("video") : null;
    return v && typeof v.webkitSetPresentationMode === "function" && typeof v.webkitEnterFullscreen === "function" ? v : null;
  }
  function enterFullscreen(node) {
    if (!node) return;
    const v = nativeFullscreenTarget(node);
    if (v) {
      v.webkitEnterFullscreen();
      return;
    }
    if (typeof node.requestFullscreen === "function") {
      const r = node.requestFullscreen();
      if (r && typeof r.catch === "function") r.catch(() => {
      });
    }
  }
  function preferNativeFullscreen(win) {
    const proto = win.Element && win.Element.prototype;
    if (!proto) return;
    for (const name of ["requestFullscreen", "webkitRequestFullscreen", "webkitRequestFullScreen"]) {
      const orig = proto[name];
      if (typeof orig !== "function") continue;
      proto[name] = function(...args) {
        const v = nativeFullscreenTarget(this);
        if (v) {
          dbg("fs-native", name, describe(this));
          try {
            v.webkitEnterFullscreen();
            return Promise.resolve();
          } catch (e) {
            dbg("fs-native-failed", String(e && e.message));
          }
        }
        return orig.apply(this, args);
      };
    }
  }
  function guardPip(win) {
    const vproto = win.HTMLVideoElement && win.HTMLVideoElement.prototype;
    if (vproto && typeof vproto.webkitSetPresentationMode === "function") {
      const set = vproto.webkitSetPresentationMode;
      vproto.webkitSetPresentationMode = function(mode) {
        if (inPip(this) && mode !== PIP) {
          rlog("pip-block", { call: "setMode", to: mode });
          return void 0;
        }
        return set.call(this, mode);
      };
    }
    if (vproto && typeof vproto.webkitExitFullscreen === "function") {
      const exit = vproto.webkitExitFullscreen;
      vproto.webkitExitFullscreen = function() {
        if (inPip(this)) {
          rlog("pip-block", { call: "exitFs" });
          return void 0;
        }
        return exit.call(this);
      };
    }
    const dproto = win.Document && win.Document.prototype;
    if (dproto && typeof dproto.exitPictureInPicture === "function") {
      const exitPip = dproto.exitPictureInPicture;
      dproto.exitPictureInPicture = function() {
        const vids = this.querySelectorAll ? this.querySelectorAll("video") : [];
        if (Array.prototype.some.call(vids, inPip)) {
          rlog("pip-block", { call: "exitPip" });
          return Promise.resolve();
        }
        return exitPip.call(this);
      };
    }
    const hiddenDesc = dproto && Object.getOwnPropertyDescriptor(dproto, "hidden");
    const realHidden = () => hiddenDesc && hiddenDesc.get && win.document ? hiddenDesc.get.call(win.document) : null;
    const onEvent = (e) => {
      const v = e.target;
      if (!v || v.tagName !== "VIDEO") return;
      rlog("pm", { t: e.type, m: v.webkitPresentationMode || null, h: realHidden() });
      if (inPip(v) && SWALLOW.has(e.type)) e.stopImmediatePropagation();
    };
    for (const t of ["webkitpresentationmodechanged", "webkitbeginfullscreen", "webkitendfullscreen", "enterpictureinpicture", "leavepictureinpicture"]) {
      win.addEventListener(t, onEvent, true);
    }
  }

  // src/quality.js
  function applyMaxQuality(videoId) {
    const p = player();
    if (!p || !p.getAvailableQualityLevels) return false;
    if (videoId) {
      const d = p.getVideoData ? p.getVideoData() : null;
      if (!d || d.video_id !== videoId) return false;
    }
    const levels = p.getAvailableQualityLevels().filter((q) => q !== "auto");
    if (!levels.length) return false;
    const best = levels[0];
    if (p.setPlaybackQualityRange) p.setPlaybackQualityRange(best, best);
    if (p.setPlaybackQuality) p.setPlaybackQuality(best);
    return true;
  }
  function maxQuality(videoId) {
    return waitFor(() => applyMaxQuality(videoId), 15e3, 500);
  }

  // src/sponsorblock.js
  var CATEGORIES = ["sponsor", "selfpromo", "interaction"];
  function segmentUrl(videoId) {
    const q = new URLSearchParams({ videoID: videoId, categories: JSON.stringify(CATEGORIES) });
    return `https://sponsor.ajay.app/api/skipSegments?${q}`;
  }
  function parseSegments(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.filter((s) => s && (!s.actionType || s.actionType === "skip") && Array.isArray(s.segment)).map((s) => s.segment).filter(([a, b]) => typeof a === "number" && typeof b === "number" && b > a).sort((x, y) => x[0] - y[0]);
  }
  function skipTarget(t, segments, duration = Infinity) {
    const end = isFinite(duration) && duration > 0 ? duration : Infinity;
    if (t >= end - 0.5) return null;
    for (const [a, b] of segments) {
      if (t >= a && t < b - 0.1) return Math.min(b, end);
    }
    return null;
  }
  var detach = null;
  var generation = 0;
  async function attachSponsorBlock(video, videoId) {
    const gen = ++generation;
    if (detach) {
      detach();
      detach = null;
    }
    if (!video || !videoId) return;
    let segments = [];
    try {
      const res = await fetch(segmentUrl(videoId));
      if (res.ok) segments = parseSegments(await res.json());
    } catch (e) {
      return;
    }
    if (gen !== generation || !segments.length) return;
    const onTime = () => {
      if (currentVideoId() !== videoId) return;
      const p = player();
      if (p && p.classList && p.classList.contains("ad-showing")) return;
      const to = skipTarget(video.currentTime, segments, video.duration);
      if (to != null) video.currentTime = to;
    };
    video.addEventListener("timeupdate", onTime);
    detach = () => video.removeEventListener("timeupdate", onTime);
  }

  // src/ui.js
  var APP_LINK = 'a[href^="vnd.youtube"]';
  var HIDE = [
    "ytm-mealbar-promo-renderer",
    "ytm-statement-banner-renderer",
    "ytm-promoted-sparkles-web-renderer",
    "ytm-promoted-video-renderer",
    "ytm-companion-ad-renderer",
    "ytm-ad-slot-renderer",
    "ad-slot-renderer",
    "ytm-paid-content-overlay-renderer",
    'ytm-engagement-panel-section-list-renderer[target-id="engagement-panel-ads"]',
    ".ytp-ad-module",
    ".ytp-ad-overlay-container",
    ".ad-container",
    ".upsell-dialog-renderer",
    "ytm-upsell-dialog-renderer",
    APP_LINK,
    `ytm-button-renderer:has(> ${APP_LINK})`,
    `ytm-bottom-sheet-renderer:has(${APP_LINK})`,
    `bottom-sheet-container:has(${APP_LINK})`
  ];
  var UI_CSS = `
${HIDE.join(",\n")} { display: none !important; }
html { touch-action: pan-x pan-y; -webkit-text-size-adjust: 100%; }
html, body {
  overscroll-behavior: none; -webkit-tap-highlight-color: transparent;
  -webkit-touch-callout: none; -webkit-user-select: none; user-select: none;
}
input, textarea, [contenteditable] { -webkit-user-select: text; user-select: text; -webkit-touch-callout: default; }
#player-container-id { touch-action: none; }
#header-bar { transition: transform .2s ease; }
html.ct-hdr-hide #header-bar { transform: translateY(-100%) !important; }
`;
  var SHORTS_CSS = `
ytm-reel-shelf-renderer,
ytm-shorts-lockup-view-model,
ytm-rich-section-renderer:has(ytm-shorts-lockup-view-model),
ytm-pivot-bar-item-renderer:has(.pivot-shorts),
ytm-video-with-context-renderer:has(a[href^="/shorts"]),
ytm-compact-video-renderer:has(a[href^="/shorts"]) { display: none !important; }
`;
  function buildCss(config) {
    return config && config.hideShorts ? UI_CSS + SHORTS_CSS : UI_CSS;
  }
  function isAppBanner(node) {
    return !!node && node.nodeName === "META" && /^apple-itunes-app$/i.test(node.getAttribute("name") || "");
  }
  function lockViewport(content) {
    const parts = String(content || "").split(",").map((s) => s.trim()).filter((s) => s && !/^(maximum-scale|user-scalable)\s*=/i.test(s));
    return [...parts, "maximum-scale=1", "user-scalable=no"].join(", ");
  }
  function scrollStep(s, y, { top = 56, dist = 24 } = {}) {
    let { hidden, anchor } = s;
    if (y <= top) return { hidden: false, anchor: y, last: y };
    const dir = Math.sign(y - s.last);
    if (dir && Math.sign(y - anchor) !== dir) anchor = s.last;
    if (y - anchor >= dist) hidden = true;
    else if (anchor - y >= dist) hidden = false;
    return { hidden, anchor, last: y };
  }
  function headerPinned(path) {
    return /^\/(watch|shorts)(\/|$)/.test(path);
  }
  function autoHideHeader(doc, win) {
    const root = doc.documentElement;
    let s = { hidden: false, anchor: 0, last: 0 };
    let queued = false;
    const apply2 = () => {
      queued = false;
      const y = win.scrollY || root.scrollTop || 0;
      s = scrollStep(s, y);
      const a = doc.activeElement;
      const search = !!a && typeof a.matches === "function" && a.matches("#header-bar input, #header-bar textarea");
      root.classList.toggle("ct-hdr-hide", s.hidden && !search && !headerPinned(win.location.pathname));
    };
    win.addEventListener("scroll", () => {
      if (!queued) {
        queued = true;
        win.requestAnimationFrame(apply2);
      }
    }, { passive: true });
    doc.addEventListener("focusin", apply2);
    for (const t of ["yt-navigate-finish", "state-navigateend", "popstate"]) win.addEventListener(t, apply2);
  }
  var bannerMetaAtStart = null;
  function topElements(doc, win) {
    if (typeof doc.elementsFromPoint !== "function") return null;
    const out = {};
    for (const y of [10, 40, 70]) {
      out[y] = doc.elementsFromPoint(win.innerWidth / 2, y).slice(0, 4).map((el2) => {
        const cls = typeof el2.className === "string" ? el2.className.trim().split(/\s+/)[0] : "";
        return `${el2.tagName.toLowerCase()}${el2.id ? `#${el2.id}` : ""}${cls ? `.${cls.slice(0, 30)}` : ""}`;
      });
    }
    return out;
  }
  function blockAppPrompts(doc) {
    const strip = (root) => root.querySelectorAll('meta[name="apple-itunes-app" i]').forEach((m) => m.remove());
    bannerMetaAtStart = !!doc.querySelector('meta[name="apple-itunes-app" i]');
    strip(doc);
    const mo = new MutationObserver((recs) => {
      for (const r of recs) for (const n of r.addedNodes) if (isAppBanner(n)) n.remove();
    });
    mo.observe(doc.documentElement || doc, { childList: true, subtree: true });
    doc.addEventListener("DOMContentLoaded", () => {
      mo.disconnect();
      strip(doc);
      if (doc.head) mo.observe(doc.head, { childList: true });
    }, { once: true });
    doc.addEventListener("click", (e) => {
      const a = e.target && typeof e.target.closest === "function" ? e.target.closest(APP_LINK) : null;
      if (a) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    }, true);
  }
  function installUi(config) {
    addStyle(buildCss(config), "ct-ui");
    const vp = document.querySelector('meta[name="viewport"]');
    if (vp) vp.setAttribute("content", lockViewport(vp.getAttribute("content")));
    for (const t of ["gesturestart", "gesturechange"]) {
      document.addEventListener(t, (e) => e.preventDefault(), { passive: false });
    }
    autoHideHeader(document, window);
    setTimeout(() => {
      try {
        rlog("banner", { meta: bannerMetaAtStart, top: topElements(document, window) });
      } catch {
      }
    }, 3e3);
  }

  // src/frame.js
  function watchHrefFrom(href, origin) {
    if (!href || typeof href !== "string") return null;
    let u;
    try {
      u = new URL(href, origin);
    } catch {
      return null;
    }
    if (u.origin !== origin) return null;
    let id = null;
    if (u.pathname === "/watch") id = u.searchParams.get("v");
    else {
      const m = u.pathname.match(/^\/shorts\/([\w-]{6,})/);
      if (m) id = m[1];
    }
    if (!id || !/^[\w-]{6,}$/.test(id)) return null;
    const out = new URLSearchParams({ v: id });
    const t = u.pathname === "/watch" && u.searchParams.get("t");
    if (t) out.set("t", t);
    return `/watch?${out}`;
  }
  function startFrameMode(win) {
    const origin = win.location.origin;
    win.addEventListener("click", (e) => {
      const a = e.target && typeof e.target.closest === "function" ? e.target.closest("a[href]") : null;
      if (!a) return;
      const href = watchHrefFrom(a.getAttribute("href"), origin);
      if (!href) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      win.parent.postMessage({ ct: "play", href }, origin);
    }, true);
    if (win.document) {
      win.document.addEventListener("play", (e) => {
        if (e.target && e.target.tagName === "VIDEO") e.target.pause();
      }, true);
    }
  }

  // src/gesture.js
  var MIN = 80;
  var RATIO = 1.5;
  var MAX_MS = 800;
  var SLOP = 8;
  var COMPLETE_P = 0.3;
  var FLICK_V = 0.4;
  var STALE_MS = 100;
  function classifySwipe(dx, dy, ms) {
    if (ms > MAX_MS) return null;
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);
    if (dy >= MIN && ay > RATIO * ax) return "down";
    if (-dy >= MIN && ay > RATIO * ax) return "up";
    if (ax >= MIN && ax > RATIO * ay) return "side";
    return null;
  }
  function shouldComplete(p, v) {
    if (v <= -FLICK_V) return false;
    return p >= COMPLETE_P || p > 0.05 && v >= FLICK_V;
  }
  function settleMs(remainingPx, v, max = 260) {
    const ms = Math.abs(remainingPx) / Math.max(Math.abs(v || 0), 0.8);
    return Math.round(Math.min(max, Math.max(140, ms)));
  }
  var round = (n) => Math.round(n * 1e3) / 1e3;
  function rectTransform(at, to, p) {
    const x = round((to.left - at.left) * p);
    const y = round((to.top - at.top) * p);
    const s = round(1 + (to.width / at.width - 1) * p);
    return `translate3d(${x}px, ${y}px, 0) scale(${s})`;
  }
  function barShift(mode, from, to, p) {
    const mini = mode === "dock" ? to : from;
    return round(from.top + (to.top - from.top) * p - mini.top) || 0;
  }
  function fitRect(box2, media) {
    if (!media.width || !media.height) return { left: 0, top: 0, width: box2.width, height: box2.height };
    const s = Math.min(box2.width / media.width, box2.height / media.height);
    const width = round(media.width * s);
    const height = round(media.height * s);
    return { left: round((box2.width - width) / 2), top: round((box2.height - height) / 2), width, height };
  }
  function needsRefit(actualWidth, expectedWidth) {
    return expectedWidth > 0 && actualWidth < 0.9 * expectedWidth;
  }
  var handlers = /* @__PURE__ */ new WeakMap();
  function attachSwipe(target, { onDown, onUp, onSide, drag } = {}) {
    if (!target) return;
    const had = handlers.has(target);
    handlers.set(target, { onDown, onUp, onSide, drag });
    if (had) return;
    let start = null;
    let active2 = null;
    let last = null;
    let prev = null;
    const cancel = () => {
      const h = active2;
      dbg("g-cancel", `active=${!!h}`);
      start = null;
      active2 = null;
      if (h) h.drag.end(0, 0);
    };
    target.addEventListener("touchstart", (e) => {
      active2 = null;
      start = e.touches && e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now(), axis: null, moves: 0, blocked: 0 } : null;
      dbg("g-start", `n=${e.touches ? e.touches.length : 0}`);
      last = prev = start && { y: start.y, t: start.t };
    }, { passive: true, capture: true });
    target.addEventListener("touchmove", (e) => {
      if (!start) return;
      if (!e.touches || e.touches.length !== 1) {
        cancel();
        return;
      }
      const dx = e.touches[0].clientX - start.x;
      const dy = e.touches[0].clientY - start.y;
      prev = last;
      last = { y: e.touches[0].clientY, t: Date.now() };
      start.moves += 1;
      if (!start.axis && Math.max(Math.abs(dx), Math.abs(dy)) >= SLOP) {
        start.axis = Math.abs(dy) >= Math.abs(dx) ? "y" : "x";
        const h = handlers.get(target) || {};
        const dir = start.axis === "y" && h.drag ? h.drag.dir() : null;
        const sign = dir === "down" ? 1 : dir === "up" ? -1 : 0;
        if (sign && sign * dy > 0 && h.drag.start(dir) !== false) active2 = { drag: h.drag, sign };
        dbg("g-axis", start.axis, `dir=${dir}`, `dx=${Math.round(dx)} dy=${Math.round(dy)}`, `drag=${!!active2}`, `cancelable=${e.cancelable}`);
      }
      if (active2) {
        if (e.cancelable) {
          e.preventDefault();
          start.blocked += 1;
        }
        active2.drag.move(Math.max(0, active2.sign * dy));
        return;
      }
      const up = dy < 0 && !!(handlers.get(target) || {}).onUp;
      if ((dy > 0 || up) && Math.abs(dy) >= Math.abs(dx) && e.cancelable) {
        e.preventDefault();
        start.blocked += 1;
      }
    }, { passive: false, capture: true });
    target.addEventListener("touchcancel", cancel, { passive: true, capture: true });
    const doc = target.ownerDocument;
    if (doc) {
      doc.addEventListener("touchstart", (e) => {
        if (e.touches && e.touches.length > 1 && start) cancel();
      }, { passive: true, capture: true });
    }
    target.addEventListener("touchend", (e) => {
      const s = start;
      const a = active2;
      start = null;
      active2 = null;
      const end = e.changedTouches && e.changedTouches[0];
      dbg("g-end", `drag=${!!a}`, s ? `moves=${s.moves} blocked=${s.blocked}` : "no-start", end && s ? `dy=${Math.round(end.clientY - s.y)}` : "");
      if (!s || !end || e.touches && e.touches.length > 0) {
        if (a) a.drag.end(0, 0);
        return;
      }
      if (a) {
        const now = Date.now();
        const fresh = last && prev && now - last.t < STALE_MS;
        const v = fresh ? a.sign * (last.y - prev.y) / Math.max(1, last.t - prev.t) : 0;
        a.drag.end(Math.max(0, a.sign * (end.clientY - s.y)), v);
        return;
      }
      const kind = classifySwipe(end.clientX - s.x, end.clientY - s.y, Date.now() - s.t);
      const h = handlers.get(target) || {};
      if (kind === "down" && h.onDown) h.onDown();
      else if (kind === "up" && h.onUp) h.onUp();
      else if (kind === "side" && h.onSide) h.onSide();
    }, { passive: true, capture: true });
  }

  // src/miniplayer.js
  var BAR_H = 90;
  var INSET = "env(safe-area-inset-bottom, 0px)";
  var DOCK_B = `var(--ct-dock-b, ${INSET})`;
  var ANIM_MS = 260;
  var EASE = "cubic-bezier(.2,.8,.2,1)";
  var SVG_NS = "http://www.w3.org/2000/svg";
  var DOCK_CSS = `
html.ct-docked, html.ct-docked body, html.ct-browsing, html.ct-browsing body { overflow: hidden !important; }
html.ct-docked #player-container-id {
  position: fixed !important; left: 0 !important; top: auto !important; bottom: ${DOCK_B} !important;
  width: 160px !important; height: 90px !important; z-index: 10000 !important;
  background: #000 !important; transform: none !important;
}
html.ct-docked #player-container-id #player,
html.ct-docked #player-container-id #movie_player,
html.ct-docked #player-container-id .html5-video-container {
  width: 160px !important; height: 90px !important; min-height: 0 !important; padding: 0 !important;
}
html.ct-docked #player-container-id video {
  width: 160px !important; height: 90px !important; left: 0 !important; top: 0 !important;
  object-fit: contain !important;
}
#ct-dock-tap { display: none; }
html.ct-docked #ct-dock-tap {
  display: block; position: absolute; inset: 0; z-index: 100; cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}
#ct-browse {
  position: fixed; top: 0; left: 0; width: 100%; height: 100%;
  border: 0; z-index: 9998; background: #fff; visibility: hidden; pointer-events: none;
}
html.ct-docked #ct-browse, html.ct-browsing #ct-browse { visibility: visible; pointer-events: auto; }
#ct-dockbar {
  position: fixed; left: 0; right: 0; bottom: ${DOCK_B}; height: ${BAR_H}px;
  padding: 0 4px 0 168px; box-sizing: border-box;
  display: flex; align-items: center; gap: 0; z-index: 9999;
  background: #0f0f0f; color: #fff; font: 500 14px/1.3 -apple-system, system-ui, sans-serif;
}
#ct-dock-title {
  flex: 1; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
  cursor: pointer; -webkit-tap-highlight-color: transparent;
}
#ct-dockbar button {
  flex: none; width: 56px; height: 56px; padding: 0; border: 0; background: transparent; color: #fff;
  display: flex; align-items: center; justify-content: center;
  cursor: pointer; -webkit-tap-highlight-color: transparent; touch-action: manipulation;
}
#ct-dockbar button svg {
  width: 28px; height: 28px; fill: none; stroke: currentColor; stroke-width: 2.2;
  stroke-linecap: round; stroke-linejoin: round; pointer-events: none;
}
#ct-dock-play .ct-i-pause, #ct-dock-play[data-playing] .ct-i-play { display: none; }
#ct-dock-play[data-playing] .ct-i-pause { display: block; }
#ct-inset-probe, #ct-safe-probe {
  position: fixed; left: 0; bottom: 0; width: 0; visibility: hidden; pointer-events: none;
}
#ct-inset-probe { height: ${DOCK_B}; }
#ct-safe-probe { height: ${INSET}; }
html.ct-dragging #player-container-id { z-index: 10000 !important; transform-origin: 0 0 !important; will-change: transform; }
html.ct-dragging #ct-browse { visibility: visible; will-change: opacity; }
html.ct-dragging #ct-dockbar { will-change: transform, opacity; }
html.ct-resizing #player-container-id #player,
html.ct-resizing #movie_player,
html.ct-resizing #player-container-id .html5-video-container,
html.ct-resizing #player-container-id video { transition: none !important; }
`;
  var ICONS = {
    play: "M8 5.5v13l10.5-6.5z",
    pause: "M9 5.5v13M15 5.5v13",
    close: "M6.5 6.5l11 11M17.5 6.5l-11 11"
  };
  var inited = false;
  var dockBar = null;
  var fullRect = null;
  var gest = null;
  var ticker = 0;
  var resizingTimer = 0;
  function freezeResize() {
    document.documentElement.classList.add("ct-resizing");
    clearTimeout(resizingTimer);
    resizingTimer = setTimeout(() => document.documentElement.classList.remove("ct-resizing"), 2500);
  }
  function isDocked() {
    return document.documentElement.classList.contains("ct-docked");
  }
  function relayout() {
    try {
      window.dispatchEvent(new Event("resize"));
    } catch (e) {
    }
  }
  function icon(name) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", `ct-i-${name}`);
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", ICONS[name]);
    svg.appendChild(path);
    return svg;
  }
  function titleText() {
    const p = player();
    const d = p && p.getVideoData ? p.getVideoData() : null;
    return d && d.title || document.title.replace(/ - YouTube$/, "");
  }
  function syncBar() {
    const bar = document.getElementById("ct-dockbar");
    if (!bar) return;
    const v = findVideo();
    const playing = !!v && !v.paused && !v.ended;
    const btn = bar.querySelector("#ct-dock-play");
    if (btn.hasAttribute("data-playing") !== playing) {
      btn.toggleAttribute("data-playing", playing);
      btn.setAttribute("aria-label", playing ? "Pause" : "Play");
    }
    const title = bar.querySelector("#ct-dock-title");
    const t = titleText();
    if (title.textContent !== t) title.textContent = t;
  }
  function togglePlay() {
    const v = findVideo();
    if (!v) return;
    if (v.paused) {
      const r = v.play();
      if (r && typeof r.then === "function") r.then(syncBar, syncBar);
    } else {
      markUserPause();
      v.pause();
    }
    syncBar();
  }
  function onTap(node, fn) {
    let t0 = null;
    let tapped = 0;
    node.addEventListener("touchstart", (e) => {
      const t = e.touches && e.touches.length === 1 ? e.touches[0] : null;
      t0 = t ? { x: t.clientX, y: t.clientY } : null;
    }, { passive: true });
    node.addEventListener("touchend", (e) => {
      const s = t0;
      t0 = null;
      const t = e.changedTouches && e.changedTouches[0];
      if (!s || !t || Math.max(Math.abs(t.clientX - s.x), Math.abs(t.clientY - s.y)) >= 8) return;
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      tapped = Date.now();
      fn();
    });
    node.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (Date.now() - tapped > 600) fn();
    });
  }
  function buildBar() {
    const bar = el("div", { id: "ct-dockbar" });
    const title = el("div", { id: "ct-dock-title" });
    const play = el("button", { id: "ct-dock-play", type: "button", "aria-label": "Play" });
    play.append(icon("play"), icon("pause"));
    const close = el("button", { id: "ct-dock-close", type: "button", "aria-label": "Close" });
    close.append(icon("close"));
    onTap(title, () => animateUndock());
    onTap(play, togglePlay);
    onTap(close, closeMini);
    bar.append(title, play, close);
    attachDockGestures(bar);
    return bar;
  }
  function ensureTapLayer(host) {
    if (host.querySelector("#ct-dock-tap")) return;
    const tap = el("div", { id: "ct-dock-tap" });
    onTap(tap, () => animateUndock());
    host.appendChild(tap);
  }
  function probe(id) {
    let n = document.getElementById(id);
    if (!n) {
      n = el("div", { id });
      document.body.appendChild(n);
    }
    return n;
  }
  function frameDoc() {
    const f = document.getElementById("ct-browse");
    try {
      return f && f.contentDocument;
    } catch {
      return null;
    }
  }
  function layoutFrame() {
    const inset = probe("ct-safe-probe").offsetHeight;
    const frame = document.getElementById("ct-browse");
    const doc = frameDoc();
    const pivot = doc && doc.querySelector("ytm-pivot-bar-renderer");
    let b = inset;
    if (pivot && doc.head) {
      let s = doc.getElementById("ct-frame-dock");
      if (!s) {
        s = doc.createElement("style");
        s.id = "ct-frame-dock";
        doc.head.appendChild(s);
      }
      const nav = `ytm-pivot-bar-renderer { padding-bottom: max(env(safe-area-inset-bottom, 0px), ${inset}px) !important; }`;
      if (!s.textContent.startsWith(nav)) s.textContent = nav;
      const r = pivot.getBoundingClientRect();
      if (r.height > 0) b = Math.max(inset, Math.round(frame.getBoundingClientRect().height - r.top));
      const css = `${nav}
ytm-app { padding-bottom: ${b + BAR_H}px !important; }`;
      if (s.textContent !== css) s.textContent = css;
    }
    const root = document.documentElement.style;
    if (root.getPropertyValue("--ct-dock-b") !== `${b}px`) root.setProperty("--ct-dock-b", `${b}px`);
    return b;
  }
  function startTicker() {
    if (ticker) return;
    ticker = setInterval(() => {
      if (!isDocked()) return;
      syncBar();
      if (!gest) layoutFrame();
    }, 1e3);
  }
  function stopTicker() {
    clearInterval(ticker);
    ticker = 0;
  }
  function prewarmBrowse() {
    if (!inited || document.getElementById("ct-browse") || !document.body) return;
    const frame = el("iframe", { id: "ct-browse", src: "/", title: "Browse" });
    frame.addEventListener("load", () => {
      if (isDocked() || isBrowsing()) layoutFrame();
    });
    document.body.appendChild(frame);
  }
  function dock() {
    if (isDocked()) return;
    const host = document.getElementById("player-container-id");
    if (!host || !currentVideoId() || !findVideo()) {
      dbg("dock-refused", `host=${!!host} id=${currentVideoId()} video=${!!findVideo()}`);
      return;
    }
    dbg("DOCKED");
    ensureTapLayer(host);
    if (!dockBar) dockBar = buildBar();
    document.body.appendChild(dockBar);
    prewarmBrowse();
    layoutFrame();
    freezeResize();
    document.documentElement.classList.add("ct-docked");
    syncBar();
    startTicker();
    relayout();
  }
  var sizeOf = (n) => n ? [n.offsetWidth, n.offsetHeight] : null;
  function fitPlayer(tag) {
    if (isDocked() || gest) return;
    const host = hostEl();
    const v = findVideo();
    if (!host || !v || !host.offsetWidth) return;
    const w = host.offsetWidth;
    const fixed = [];
    for (const sel of ["#player", "#movie_player", ".html5-video-container"]) {
      const n = host.querySelector(sel);
      if (!n || !needsRefit(n.offsetWidth, w)) continue;
      n.style.removeProperty("width");
      n.style.removeProperty("height");
      const parent = n.parentElement;
      if (needsRefit(n.offsetWidth, w) && parent) {
        n.style.setProperty("width", `${parent.clientWidth}px`);
        n.style.setProperty("height", `${parent.clientHeight}px`);
      }
      fixed.push(sel);
    }
    const box2 = host.querySelector("#movie_player") || host;
    const want = fitRect({ width: box2.offsetWidth, height: box2.offsetHeight }, { width: v.videoWidth, height: v.videoHeight });
    if (needsRefit(v.offsetWidth, want.width)) {
      for (const k of ["width", "height", "left", "top"]) v.style.setProperty(k, `${want[k]}px`);
      fixed.push("video");
    }
    if (fixed.length) dbg("fit", tag, fixed.join(","));
    if (tag !== null) {
      rlog("fit", { at: tag, host: [w, host.offsetHeight], mp: sizeOf(host.querySelector("#movie_player")), v: sizeOf(v), vs: [v.videoWidth, v.videoHeight], fixed });
    }
  }
  function isBrowsing() {
    return document.documentElement.classList.contains("ct-browsing");
  }
  function undock() {
    const html = document.documentElement;
    const was = isDocked() || html.classList.contains("ct-browsing");
    dbg("undock", `was=${was}`);
    stopTicker();
    const bar = document.getElementById("ct-dockbar");
    if (bar) bar.remove();
    if (was) freezeResize();
    html.classList.remove("ct-docked", "ct-browsing");
    relayout();
    if (!was) return;
    fitPlayer("0");
    requestAnimationFrame(() => fitPlayer(null));
    for (const ms of [150, 400, 1e3]) setTimeout(() => fitPlayer(null), ms);
    setTimeout(() => fitPlayer("2000"), 2e3);
  }
  function spaNavigate(href, landed) {
    const before = location.href;
    const a = el("a", { href, style: "display:none" });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => {
      if (location.href === before && !landed()) location.assign(href);
    }, 3e3);
  }
  function browseHref() {
    const frame = document.getElementById("ct-browse");
    try {
      const l = frame.contentWindow.location;
      if (l.origin === location.origin && !watchHrefFrom(l.href, location.origin)) return l.pathname + l.search;
    } catch {
    }
    return "/";
  }
  function closeMini() {
    if (gest) return;
    const v = findVideo();
    markUserPause();
    if (v) v.pause();
    const frame = document.getElementById("ct-browse");
    if (!isDocked() || !frame) {
      undock();
      return;
    }
    stopTicker();
    if (dockBar) dockBar.remove();
    const html = document.documentElement;
    html.classList.add("ct-browsing");
    html.classList.remove("ct-docked");
    layoutFrame();
    try {
      if (navigator.mediaSession) navigator.mediaSession.metadata = null;
    } catch {
    }
    const href = browseHref();
    rlog("close-mini");
    spaNavigate(href, () => !currentVideoId());
  }
  function hostEl() {
    return document.getElementById("player-container-id");
  }
  function rectOf(n) {
    const r = n.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width };
  }
  function miniRect() {
    return { left: 0, top: probe("ct-inset-probe").getBoundingClientRect().top - BAR_H, width: 160 };
  }
  function paint(g, p) {
    g.p = p;
    g.host.style.setProperty("transform", rectTransform(g.from, g.to, p), "important");
    const o = String(g.mode === "dock" ? p : 1 - p);
    g.bar.style.transform = `translate3d(0, ${barShift(g.mode, g.from, g.to, p)}px, 0)`;
    g.bar.style.opacity = o;
    if (g.frame) g.frame.style.opacity = o;
  }
  function clearPaint(g) {
    g.host.style.removeProperty("transform");
    g.host.style.removeProperty("transition");
    for (const n of [g.bar, g.frame]) {
      if (!n) continue;
      n.style.removeProperty("transform");
      n.style.removeProperty("opacity");
      n.style.removeProperty("transition");
    }
  }
  function beginGesture(mode) {
    const host = hostEl();
    if (gest || !host || !currentVideoId() || !findVideo() || (mode === "dock" ? isDocked() : !isDocked())) {
      dbg("begin-refused", mode, `gest=${!!gest} host=${!!host} id=${currentVideoId()} video=${!!findVideo()} docked=${isDocked()}`);
      return false;
    }
    host.style.removeProperty("transform");
    host.style.removeProperty("transition");
    let from;
    let to;
    if (mode === "dock") {
      fullRect = rectOf(host);
      from = fullRect;
      prewarmBrowse();
      layoutFrame();
      to = miniRect();
      ensureTapLayer(host);
      if (!dockBar) dockBar = buildBar();
      document.body.appendChild(dockBar);
      syncBar();
    } else {
      from = rectOf(host);
      to = fullRect || { left: 0, top: 0, width: window.innerWidth };
    }
    dbg("begin", mode, `from.top=${Math.round(from.top)} to.top=${Math.round(to.top)} w=${Math.round(from.width)}`);
    gest = {
      host,
      mode,
      from,
      to,
      p: 0,
      span: Math.max(1, Math.abs(to.top - from.top)),
      bar: dockBar,
      frame: document.getElementById("ct-browse")
    };
    document.documentElement.classList.add("ct-dragging");
    paint(gest, 0);
    return true;
  }
  function moveGesture(d) {
    if (gest) paint(gest, Math.min(1, d / gest.span));
  }
  function settle(g, complete, v = 0) {
    const target = complete ? 1 : 0;
    const ms = settleMs(Math.abs(target - g.p) * g.span, v, ANIM_MS);
    const tr = (...props) => props.map((p) => `${p} ${ms}ms ${EASE}`).join(", ");
    void g.host.offsetWidth;
    g.host.style.setProperty("transition", tr("transform"), "important");
    g.bar.style.transition = tr("transform", "opacity");
    if (g.frame) g.frame.style.transition = tr("opacity");
    paint(g, target);
    setTimeout(() => {
      clearPaint(g);
      document.documentElement.classList.remove("ct-dragging");
      gest = null;
      if (g.mode === "dock") {
        if (complete) dock();
        else g.bar.remove();
      } else if (complete) {
        undock();
      }
    }, ms + 20);
  }
  function endGesture(d, v) {
    if (!gest) return;
    const complete = shouldComplete(Math.min(1, d / gest.span), v);
    dbg("end", `d=${Math.round(d)} span=${Math.round(gest.span)} v=${v.toFixed(2)} complete=${complete}`);
    settle(gest, complete, v);
  }
  function animateUndock() {
    if (beginGesture("undock")) settle(gest, true);
    else if (!gest && isDocked()) undock();
  }
  function attachDockGestures(target) {
    attachSwipe(target, {
      onSide: () => {
        if (isDocked() && !gest) closeMini();
      },
      onUp: () => {
        if (!isDocked() && !gest) {
          rlog("fs-swipe");
          enterFullscreen(hostEl());
        }
      },
      drag: {
        dir: () => gest ? null : isDocked() ? "up" : "down",
        start: (dir) => beginGesture(dir === "down" ? "dock" : "undock"),
        move: moveGesture,
        end: endGesture
      }
    });
  }
  function initMiniPlayer() {
    if (inited) return;
    inited = true;
    addStyle(DOCK_CSS, "ct-dock");
    window.addEventListener("message", (e) => {
      const frame = document.getElementById("ct-browse");
      if (!frame || e.source !== frame.contentWindow) return;
      if (e.origin !== location.origin || !e.data || e.data.ct !== "play") return;
      const href = watchHrefFrom(e.data.href, location.origin);
      if (!href) return;
      undock();
      const want = new URL(href, location.origin).searchParams.get("v");
      spaNavigate(href, () => currentVideoId() === want);
    });
    for (const t of ["play", "playing", "pause", "ended", "emptied"]) document.addEventListener(t, syncBar, true);
  }

  // src/main.js
  var lateAd = null;
  var badgeNote = "";
  function badge(version) {
    safe("badge", () => showBadge(`Clean Tube ${version}${badgeNote}`));
    badgeNote = "";
  }
  function inFrame() {
    try {
      return window.top !== window;
    } catch {
      return true;
    }
  }
  function watchNavigation(fn) {
    let last = null;
    const check = () => {
      const key = `${location.pathname}|${currentVideoId() || ""}`;
      if (key === last) return;
      last = key;
      const r = safe("nav", fn);
      if (r && typeof r.catch === "function") r.catch((e) => console.warn("[clean-tube] nav", e));
    };
    for (const t of ["yt-navigate-finish", "state-navigateend"]) {
      document.addEventListener(t, check);
      window.addEventListener(t, check);
    }
    window.addEventListener("popstate", check);
    setInterval(check, 1e3);
    onReady(check);
  }
  async function onWatchPage(config, version) {
    const id = currentVideoId();
    rlog("nav", { path: location.pathname, watch: !!id });
    if (!id) {
      if (isDocked()) undock();
      return;
    }
    if (isBrowsing()) undock();
    badge(version);
    const video = await waitFor(findVideo, 15e3, 250);
    if (!video || currentVideoId() !== id) {
      rlog("no-video");
      return;
    }
    safe("pip", () => enablePip(video, config.autoPip));
    if (config.miniPlayer) {
      safe("swipe", () => {
        const host = document.getElementById("player-container-id");
        dbg("attach", host ? describe(host) : "NO-HOST", `video-in-host=${!!(host && host.contains(video))}`);
        attachDockGestures(host);
      });
    }
    if (config.sponsorBlock) {
      safe("sponsorblock", () => attachSponsorBlock(video, id).catch(() => {
      }));
    }
    if (config.maxQuality) {
      safe("quality", () => {
        const r = maxQuality(id);
        if (r && r.catch) r.catch(() => {
        });
      });
    }
    const ready = await waitFor(() => {
      const p = player();
      const d = p && p.getVideoData ? p.getVideoData() : null;
      return d && d.video_id === id;
    }, 1e4, 250);
    if (ready && currentVideoId() === id && lateAd === id) {
      lateAd = null;
      safe("late-reload", () => {
        const p = player();
        const t = p.getCurrentTime ? p.getCurrentTime() : 0;
        dbg("late-reload", id, `t=${t}`);
        rlog("late-reload", { t: Math.round(t) });
        p.loadVideoById({ videoId: id, startSeconds: p.classList.contains("ad-showing") ? 0 : t });
      });
    }
    if (ready && currentVideoId() === id) safe("mediasession", () => setupMediaSession(video, id));
    if (config.miniPlayer) setTimeout(() => safe("prewarm", prewarmBrowse), 4e3);
  }
  function run() {
    if (location.hostname !== "m.youtube.com") return;
    if (new URLSearchParams(location.search).get("cleantube") === "off") return;
    const config = loadConfig(typeof CT_CONFIG !== "undefined" ? CT_CONFIG : void 0);
    const late = document.readyState !== "loading" || !!window.ytInitialPlayerResponse;
    const version = true ? "1.4.7" : "?";
    if (!inFrame()) {
      safe("remotelog", () => {
        const nav = performance.getEntriesByType ? performance.getEntriesByType("navigation")[0] : null;
        let op = false;
        try {
          op = !!window.opener;
        } catch {
          op = true;
        }
        startRemoteLog(window, {
          v: version,
          ready: document.readyState,
          late,
          ipr: !!window.ytInitialPlayerResponse,
          w: innerWidth,
          h: innerHeight,
          os: (navigator.userAgent.match(/OS (\d+[_\d]*)/) || [])[1] || null,
          wd: !!navigator.webdriver,
          nt: nav && nav.type || null,
          hl: history.length,
          op,
          ref: pathTag(document.referrer, location.origin)
        });
        watchOpens(window, "top", rlog);
        window.addEventListener("message", (e) => {
          if (e.origin === location.origin && e.data && e.data.ct === "log") rlog(String(e.data.ev), e.data.d);
        });
      });
    }
    if (!inFrame()) lateAd = safe("late", () => lateAdVideo(window)) || null;
    if (lateAd) rlog("late-ad");
    safe("hooks", () => installHooks(window));
    safe("appprompts", () => blockAppPrompts(document));
    onReady(() => safe("ui", () => installUi(config)));
    if (inFrame()) {
      let ours = false;
      try {
        ours = !!window.frameElement && window.frameElement.id === "ct-browse";
      } catch {
      }
      if (ours) {
        safe("frame", () => startFrameMode(window));
        safe("frameopens", () => watchOpens(window, "frame", (ev, d) => window.parent.postMessage({ ct: "log", ev, d }, location.origin)));
      }
      return;
    }
    badgeNote = `${late ? " \xB7 late" : ""}${lateAd ? " \xB7 reloading ad-free" : ""}`;
    dbg(`clean-tube ${version}`, `${innerWidth}x${innerHeight}`, `ready=${document.readyState}`, `late=${late}`, `lateAd=${lateAd}`);
    onReady(() => {
      if (!currentVideoId()) badge(version);
      safe("flushdebug", flushDebug);
      safe("touchprobe", () => installTouchProbe(document));
    });
    if (config.autoPip) {
      safe("fullscreen", () => preferNativeFullscreen(window));
      safe("pipguard", () => guardPip(window));
    }
    safe("visibility", () => installVisibilityOverride(window));
    safe("keepalive", () => installKeepAlive(window));
    safe("adskip", () => startAdSkip());
    if (config.miniPlayer) onReady(() => safe("miniplayer", () => initMiniPlayer()));
    watchNavigation(() => onWatchPage(config, version));
  }
  run();
})();
