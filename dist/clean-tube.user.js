// ==UserScript==
// @name         Clean Tube
// @namespace    https://github.com/csavvas1/clean-tube
// @version      1.2.0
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

  // src/util.js
  function safe(name, fn) {
    try {
      return fn();
    } catch (e) {
      console.warn("[clean-tube]", name, e);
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
    "compactPromotedVideoRenderer"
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
  function pruneAds(root) {
    if (!root || typeof root !== "object") return root;
    const seen = /* @__PURE__ */ new WeakSet();
    const stack = [root];
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== "object" || seen.has(node)) continue;
      seen.add(node);
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) {
          if (isAdItem(node[i])) node.splice(i, 1);
          else if (node[i] && typeof node[i] === "object") stack.push(node[i]);
        }
      } else {
        for (const k of AD_KEYS) if (k in node) delete node[k];
        for (const k of Object.keys(node)) {
          const v = node[k];
          if (v && typeof v === "object") stack.push(v);
        }
      }
    }
    return root;
  }

  // src/hooks.js
  function tryPrune(o) {
    try {
      pruneAds(o);
    } catch (e) {
      console.warn("[clean-tube] prune", e);
    }
    return o;
  }
  function trap(win, name) {
    let value = win[name];
    if (value && typeof value === "object") tryPrune(value);
    try {
      Object.defineProperty(win, name, {
        configurable: true,
        enumerable: true,
        get() {
          return value;
        },
        set(v) {
          value = v && typeof v === "object" ? tryPrune(v) : v;
        }
      });
    } catch (e) {
      console.warn("[clean-tube] trap", name, e);
    }
  }
  function installHooks(win) {
    const origParse = win.JSON.parse;
    win.JSON.parse = function parse(text, reviver) {
      const r = origParse.call(this, text, reviver);
      return hasAdText(text) ? tryPrune(r) : r;
    };
    const proto = win.Response && win.Response.prototype;
    if (proto && typeof proto.json === "function") {
      const origJson = proto.json;
      proto.json = function json() {
        return origJson.call(this).then(tryPrune);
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
    const resume = (v) => {
      if (v.paused && !v.ended) v.play().catch(() => {
      });
    };
    const check = (v) => shouldResume({
      ended: v.ended,
      now: Date.now(),
      lastUserAt,
      hidden: realHidden(),
      hiddenAt: realHiddenAt
    });
    const swallow = (e) => {
      if (e.type !== "blur") {
        if (realHidden()) {
          realHiddenAt = Date.now();
        } else if (interrupted) {
          const v = interrupted;
          interrupted = null;
          if (Date.now() - lastUserAt >= USER_MS) resume(v);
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
    doc.addEventListener("pause", (e) => {
      const v = e.target;
      if (!v || v.tagName !== "VIDEO") return;
      if (check(v)) {
        interrupted = v;
        resume(v);
      } else if (!v.ended && Date.now() - lastUserAt >= USER_MS) {
        setTimeout(() => {
          if (check(v)) {
            interrupted = v;
            resume(v);
          }
        }, 500);
      }
    }, true);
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
    const set = (action, fn) => {
      try {
        ms.setActionHandler(action, fn);
      } catch (e) {
      }
    };
    const v = () => findVideo() || video;
    set("play", () => v().play());
    set("pause", () => {
      markUserPause();
      v().pause();
    });
    set("seekbackward", (d) => {
      const x = v();
      x.currentTime = Math.max(0, x.currentTime - (d && d.seekOffset || 10));
    });
    set("seekforward", (d) => {
      const x = v();
      x.currentTime = Math.min(x.duration || Infinity, x.currentTime + (d && d.seekOffset || 10));
    });
    set("seekto", (d) => {
      if (d && typeof d.seekTime === "number") v().currentTime = d.seekTime;
    });
  }

  // src/adskip.js
  var SKIP_SELECTORS = [
    ".ytp-ad-skip-button",
    ".ytp-ad-skip-button-modern",
    ".ytp-skip-ad-button",
    ".ytp-ad-skip-button-container button"
  ].join(",");
  var AD_RATE = 16;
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
      saved = null;
    };
    timer = setInterval(() => {
      const p = player();
      const v = findVideo();
      if (saved && saved.el !== v) restore();
      if (!p || !v) return;
      if (p.classList.contains("ad-showing")) {
        if (!saved) saved = { el: v, muted: v.muted, rate: v.playbackRate };
        v.muted = true;
        if (v.playbackRate !== AD_RATE) {
          try {
            v.playbackRate = AD_RATE;
          } catch (e) {
          }
        }
        const btn = p.querySelector(SKIP_SELECTORS);
        if (btn) btn.click();
      } else {
        restore();
      }
    }, 300);
  }

  // src/pip.js
  function enablePip(video, auto) {
    if (!video) return;
    video.removeAttribute("disablepictureinpicture");
    video.disablePictureInPicture = false;
    if (auto) {
      video.setAttribute("autopictureinpicture", "");
      video.autoPictureInPicture = true;
    }
    video.setAttribute("playsinline", "");
  }
  function togglePip(video) {
    if (!video) return;
    if (typeof video.webkitSetPresentationMode === "function") {
      const mode = video.webkitPresentationMode === "picture-in-picture" ? "inline" : "picture-in-picture";
      video.webkitSetPresentationMode(mode);
    } else if (document.pictureInPictureElement) {
      document.exitPictureInPicture().catch(() => {
      });
    } else if (video.requestPictureInPicture) {
      video.requestPictureInPicture().catch(() => {
      });
    }
  }
  function installButtons({ getVideo, onDock, showDock }) {
    const host = document.getElementById("player-container-id");
    if (!host || host.querySelector("#ct-buttons")) return;
    const wrap = el("div", { id: "ct-buttons" });
    const pipBtn = el("button", { id: "ct-pip", type: "button", "aria-label": "Picture in picture" }, "PiP");
    pipBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      togglePip(getVideo());
    });
    wrap.appendChild(pipBtn);
    if (showDock) {
      const dockBtn = el("button", { id: "ct-dock-btn", type: "button", "aria-label": "Mini player" }, "\u2304");
      dockBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        onDock();
      });
      wrap.appendChild(dockBtn);
    }
    host.appendChild(wrap);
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
#ct-buttons { position: absolute; top: 8px; left: 8px; z-index: 60; display: flex; gap: 6px; }
#ct-pip, #ct-dock-btn {
  min-width: 36px; height: 30px; padding: 0 8px; border: 0; border-radius: 15px;
  background: rgba(0,0,0,.55); color: #fff; font: 600 13px/30px -apple-system, system-ui, sans-serif;
  -webkit-tap-highlight-color: transparent; cursor: pointer;
}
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
  function blockAppPrompts(doc) {
    const strip = (root) => root.querySelectorAll('meta[name="apple-itunes-app" i]').forEach((m) => m.remove());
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
    if (ax >= MIN && ax > RATIO * ay) return "side";
    return null;
  }
  function shouldComplete(p, v) {
    if (v <= -FLICK_V) return false;
    return p >= COMPLETE_P || p > 0.05 && v >= FLICK_V;
  }
  var round = (n) => Math.round(n * 1e3) / 1e3;
  function rectTransform(at, to, p) {
    const x = round((to.left - at.left) * p);
    const y = round((to.top - at.top) * p);
    const s = round(1 + (to.width / at.width - 1) * p);
    return `translate3d(${x}px, ${y}px, 0) scale(${s})`;
  }
  var handlers = /* @__PURE__ */ new WeakMap();
  function attachSwipe(target, { onDown, onSide, drag } = {}) {
    if (!target) return;
    const had = handlers.has(target);
    handlers.set(target, { onDown, onSide, drag });
    if (had) return;
    let start = null;
    let active = null;
    let last = null;
    let prev = null;
    const cancel = () => {
      const h = active;
      start = null;
      active = null;
      if (h) h.drag.end(0, 0);
    };
    target.addEventListener("touchstart", (e) => {
      active = null;
      start = e.touches && e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now(), axis: null } : null;
      last = prev = start && { y: start.y, t: start.t };
    }, { passive: true });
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
      if (!start.axis && Math.max(Math.abs(dx), Math.abs(dy)) >= SLOP) {
        start.axis = Math.abs(dy) >= Math.abs(dx) ? "y" : "x";
        const h = handlers.get(target) || {};
        const dir = start.axis === "y" && h.drag ? h.drag.dir() : null;
        const sign = dir === "down" ? 1 : dir === "up" ? -1 : 0;
        if (sign && sign * dy > 0 && h.drag.start(dir) !== false) active = { drag: h.drag, sign };
      }
      if (active) {
        if (e.cancelable) e.preventDefault();
        active.drag.move(Math.max(0, active.sign * dy));
        return;
      }
      if (dy > 0 && dy >= Math.abs(dx) && e.cancelable) e.preventDefault();
    }, { passive: false });
    target.addEventListener("touchcancel", cancel, { passive: true });
    const doc = target.ownerDocument;
    if (doc) {
      doc.addEventListener("touchstart", (e) => {
        if (e.touches && e.touches.length > 1 && start) cancel();
      }, { passive: true, capture: true });
    }
    target.addEventListener("touchend", (e) => {
      const s = start;
      const a = active;
      start = null;
      active = null;
      const end = e.changedTouches && e.changedTouches[0];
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
      else if (kind === "side" && h.onSide) h.onSide();
    }, { passive: true });
  }

  // src/miniplayer.js
  var BAR_H = "90px";
  var INSET = "env(safe-area-inset-bottom, 0px)";
  var ANIM_MS = 260;
  var EASE = "cubic-bezier(.2,.8,.2,1)";
  var DOCK_CSS = `
html.ct-docked, html.ct-docked body { overflow: hidden !important; }
html.ct-docked #player-container-id {
  position: fixed !important; left: 0 !important; top: auto !important; bottom: ${INSET} !important;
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
html.ct-docked #ct-buttons { display: none !important; }
#ct-dock-tap { display: none; }
html.ct-docked #ct-dock-tap {
  display: block; position: absolute; inset: 0; z-index: 100; cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}
#ct-browse {
  position: fixed; top: 0; left: 0; width: 100%; height: calc(100% - ${BAR_H} - ${INSET});
  border: 0; z-index: 9998; background: #fff; visibility: hidden; pointer-events: none;
}
html.ct-docked #ct-browse { visibility: visible; pointer-events: auto; }
#ct-dockbar {
  position: fixed; left: 0; right: 0; bottom: 0; height: calc(${BAR_H} + ${INSET});
  padding: 0 8px ${INSET} 168px; box-sizing: border-box;
  display: flex; align-items: center; gap: 4px; z-index: 9999;
  background: #0f0f0f; color: #fff; font: 500 14px/1.3 -apple-system, system-ui, sans-serif;
}
#ct-dock-title {
  flex: 1; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
  cursor: pointer; -webkit-tap-highlight-color: transparent;
}
#ct-inset-probe {
  position: fixed; left: 0; bottom: ${INSET}; width: 0; height: 0; visibility: hidden; pointer-events: none;
}
html.ct-dragging #player-container-id { z-index: 10000 !important; transform-origin: 0 0 !important; will-change: transform; }
html.ct-dragging #ct-browse { visibility: visible; opacity: var(--ct-o, 1); }
html.ct-dragging #ct-dockbar { opacity: var(--ct-o, 1); }
html.ct-settling #ct-browse, html.ct-settling #ct-dockbar { transition: opacity ${ANIM_MS}ms; }
#ct-dockbar button {
  width: 44px; height: 44px; border: 0; background: transparent; color: #fff; font-size: 20px;
  cursor: pointer; -webkit-tap-highlight-color: transparent;
}
`;
  var inited = false;
  var dockBar = null;
  var fullRect = null;
  var gest = null;
  function isDocked() {
    return document.documentElement.classList.contains("ct-docked");
  }
  function relayout() {
    try {
      window.dispatchEvent(new Event("resize"));
    } catch (e) {
    }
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
    bar.querySelector("#ct-dock-play").textContent = v && !v.paused ? "\u275A\u275A" : "\u25B6";
    bar.querySelector("#ct-dock-title").textContent = titleText();
  }
  function togglePlay() {
    const v = findVideo();
    if (!v) return;
    if (v.paused) v.play().catch(() => {
    });
    else v.pause();
  }
  function buildBar() {
    const bar = el("div", { id: "ct-dockbar" });
    const title = el("div", { id: "ct-dock-title" });
    const play = el("button", { id: "ct-dock-play", type: "button", "aria-label": "Play/pause" });
    const close = el("button", { id: "ct-dock-close", type: "button", "aria-label": "Close mini player" }, "\u2715");
    title.addEventListener("click", () => animateUndock());
    play.addEventListener("click", (e) => {
      e.stopPropagation();
      togglePlay();
      syncBar();
    });
    close.addEventListener("click", (e) => {
      e.stopPropagation();
      closeMini();
    });
    bar.append(title, play, close);
    attachDockGestures(bar);
    return bar;
  }
  function ensureTapLayer(host) {
    if (host.querySelector("#ct-dock-tap")) return;
    const tap = el("div", { id: "ct-dock-tap" });
    tap.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      animateUndock();
    });
    host.appendChild(tap);
  }
  function prewarmBrowse() {
    if (!inited || document.getElementById("ct-browse") || !document.body) return;
    document.body.appendChild(el("iframe", { id: "ct-browse", src: "/", title: "Browse" }));
  }
  function dock() {
    if (isDocked()) return;
    const host = document.getElementById("player-container-id");
    if (!host || !currentVideoId() || !findVideo()) return;
    ensureTapLayer(host);
    if (!dockBar) dockBar = buildBar();
    document.body.appendChild(dockBar);
    prewarmBrowse();
    document.documentElement.classList.add("ct-docked");
    syncBar();
    relayout();
  }
  function undock() {
    const bar = document.getElementById("ct-dockbar");
    if (bar) bar.remove();
    document.documentElement.classList.remove("ct-docked");
    relayout();
  }
  function closeMini() {
    const v = findVideo();
    if (v) v.pause();
    undock();
  }
  function hostEl() {
    return document.getElementById("player-container-id");
  }
  function rectOf(n) {
    const r = n.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width };
  }
  function miniRect() {
    let probe = document.getElementById("ct-inset-probe");
    if (!probe) {
      probe = el("div", { id: "ct-inset-probe" });
      document.body.appendChild(probe);
    }
    return { left: 0, top: probe.getBoundingClientRect().top - 90, width: 160 };
  }
  function paint(g, p) {
    g.p = p;
    g.host.style.setProperty("transform", rectTransform(g.from, g.to, p), "important");
    document.documentElement.style.setProperty("--ct-o", String(g.mode === "dock" ? p : 1 - p));
  }
  function beginGesture(mode) {
    const host = hostEl();
    if (gest || !host || !currentVideoId() || !findVideo()) return false;
    if (mode === "dock" ? isDocked() : !isDocked()) return false;
    host.style.removeProperty("transform");
    host.style.removeProperty("transition");
    let from;
    let to;
    if (mode === "dock") {
      fullRect = rectOf(host);
      from = fullRect;
      to = miniRect();
      ensureTapLayer(host);
      if (!dockBar) dockBar = buildBar();
      document.body.appendChild(dockBar);
      syncBar();
      prewarmBrowse();
    } else {
      from = rectOf(host);
      to = fullRect || { left: 0, top: 0, width: window.innerWidth };
    }
    gest = { host, mode, from, to, span: Math.max(1, Math.abs(to.top - from.top)), p: 0, next: 0, raf: 0 };
    document.documentElement.classList.add("ct-dragging");
    paint(gest, 0);
    return true;
  }
  function moveGesture(d) {
    const g = gest;
    if (!g) return;
    g.next = Math.min(1, d / g.span);
    if (!g.raf) g.raf = requestAnimationFrame(() => {
      g.raf = 0;
      if (gest === g) paint(g, g.next);
    });
  }
  function settle(g, complete) {
    if (g.raf) {
      cancelAnimationFrame(g.raf);
      g.raf = 0;
    }
    const html = document.documentElement;
    void g.host.offsetWidth;
    html.classList.add("ct-settling");
    g.host.style.setProperty("transition", `transform ${ANIM_MS}ms ${EASE}`, "important");
    paint(g, complete ? 1 : 0);
    setTimeout(() => {
      if (g.mode === "dock") {
        if (complete) dock();
        else if (dockBar) dockBar.remove();
      } else if (complete) {
        undock();
      }
      g.host.style.removeProperty("transform");
      g.host.style.removeProperty("transition");
      html.classList.remove("ct-dragging", "ct-settling");
      html.style.removeProperty("--ct-o");
      gest = null;
    }, ANIM_MS + 20);
  }
  function endGesture(d, v) {
    if (gest) settle(gest, shouldComplete(Math.min(1, d / gest.span), v));
  }
  function animateDock() {
    if (beginGesture("dock")) settle(gest, true);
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
      drag: {
        dir: () => gest ? null : isDocked() ? "up" : "down",
        start: (dir) => beginGesture(dir === "down" ? "dock" : "undock"),
        move: moveGesture,
        end: endGesture
      }
    });
  }
  function openWatch(href) {
    const want = new URL(href, location.origin).searchParams.get("v");
    const before = location.href;
    const a = el("a", { href, style: "display:none" });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => {
      if (location.href === before && currentVideoId() !== want) location.assign(href);
    }, 3e3);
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
      openWatch(href);
    });
    document.addEventListener("play", syncBar, true);
    document.addEventListener("pause", syncBar, true);
  }

  // src/main.js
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
  async function onWatchPage(config) {
    const id = currentVideoId();
    if (!id) {
      if (isDocked()) undock();
      return;
    }
    const video = await waitFor(findVideo, 15e3, 250);
    if (!video || currentVideoId() !== id) return;
    safe("pip", () => enablePip(video, config.autoPip));
    safe("buttons", () => installButtons({ getVideo: findVideo, onDock: animateDock, showDock: config.miniPlayer }));
    if (config.miniPlayer) {
      safe("swipe", () => attachDockGestures(document.getElementById("player-container-id")));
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
    if (ready && currentVideoId() === id) safe("mediasession", () => setupMediaSession(video, id));
    if (config.miniPlayer) setTimeout(() => safe("prewarm", prewarmBrowse), 4e3);
  }
  function run() {
    if (location.hostname !== "m.youtube.com") return;
    if (new URLSearchParams(location.search).get("cleantube") === "off") return;
    const config = loadConfig(typeof CT_CONFIG !== "undefined" ? CT_CONFIG : void 0);
    safe("hooks", () => installHooks(window));
    safe("appprompts", () => blockAppPrompts(document));
    onReady(() => safe("ui", () => installUi(config)));
    if (inFrame()) {
      let ours = false;
      try {
        ours = !!window.frameElement && window.frameElement.id === "ct-browse";
      } catch {
      }
      if (ours) safe("frame", () => startFrameMode(window));
      return;
    }
    safe("visibility", () => installVisibilityOverride(window));
    safe("adskip", () => startAdSkip());
    if (config.miniPlayer) onReady(() => safe("miniplayer", () => initMiniPlayer()));
    watchNavigation(() => onWatchPage(config));
  }
  run();
})();
