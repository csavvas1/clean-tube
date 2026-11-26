# Clean Tube Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One userscript (`dist/clean-tube.user.js`) that makes m.youtube.com in iPhone Safari ad-free and app-like: ads pruned at source, background/lock-screen playback, PiP, swipe-down mini player, SponsorBlock, max quality.

**Architecture:** Small ES modules in `src/`, bundled by esbuild into one IIFE, prefixed with a userscript header + editable config block. Runs via the free Userscripts Safari extension with `@inject-into page` at `document-start`. The script also runs inside its own same-origin browse iframe ("frame mode") which powers the mini player.

**Tech Stack:** Node 22 (node:test, ESM), esbuild 0.25, Python Playwright (system Chrome via `channel="chrome"`, iPhone 15 profile) for e2e, git + public GitHub repo `csavvas1/clean-tube` for distribution.

**Spec:** `docs/superpowers/specs/2026-11-25-clean-tube-design.md`

**Hard rules for every task:**
- Never use `innerHTML`/`outerHTML`/`insertAdjacentHTML` (m.youtube.com enforces Trusted Types). Build DOM with `createElement` + `textContent`.
- `src/` modules must not touch `window`/`document`/`location` at import time (unit tests import them in Node). Only inside functions.
- Run Python via `py`, never `python`.
- All commands below run from the repo root.

---

## File Structure

| File | Responsibility |
|---|---|
| `package.json` | name, version (= userscript `@version`), scripts `build`/`test`, devDep esbuild |
| `.gitignore` | `node_modules/` |
| `scripts/header.mjs` | `header(version)` → userscript metadata block; `CONFIG_BLOCK` text |
| `build.mjs` | esbuild bundle `src/main.js` → `dist/clean-tube.user.js` + `dist/clean-tube.meta.js` |
| `smoke/smoke.user.js` | hand-written iPhone smoke test (injection + hook timing) |
| `src/config.js` | defaults merged with `CT_CONFIG` from the build's config block |
| `src/util.js` | `safe`, `onReady`, `el`, `addStyle`, `findVideo`, `player`, `currentVideoId`, `waitFor` |
| `src/prune.js` | pure `pruneAds(obj)`, `hasAdText(str)` |
| `src/hooks.js` | `installHooks(win)` — JSON.parse, Response.json, ytInitial* setter traps |
| `src/background.js` | `installVisibilityOverride(win)`, `setupMediaSession(video, videoId)` |
| `src/adskip.js` | `startAdSkip()` fallback for ads that slip through |
| `src/pip.js` | `enablePip(video, auto)`, `togglePip(video)`, `installButtons({ getVideo, onDock, showDock })` |
| `src/quality.js` | `maxQuality()`, `applyMaxQuality()` with retries |
| `src/sponsorblock.js` | `segmentUrl`, `parseSegments`, `skipTarget` (pure) + `attachSponsorBlock(video, id)` |
| `src/ui.js` | `UI_CSS`, `SHORTS_CSS`, pure `buildCss(config)`, `installUi(config)` |
| `src/gesture.js` | pure `classifySwipe(dx, dy, ms)` + `attachSwipe(target, { onDown, onSide })` |
| `src/frame.js` | pure `watchHrefFrom(href, origin)` + `startFrameMode(win)` — intercept video taps inside the browse iframe |
| `src/miniplayer.js` | `DOCK_CSS`, `initMiniPlayer()`, `dock()`, `undock()`, `closeMini()`, `isDocked()` |
| `src/main.js` | entry: host guard, kill switch, frame detection, SPA navigation, wires all modules |
| `test/*.test.js` | node:test units for header, config, util, prune, hooks, sponsorblock, ui, gesture, frame |
| `e2e/e2e.py` | Playwright checks (a)–(f) from the spec |
| `README.md` | iPhone install + settings guide |

DOM-heavy code (background, adskip, pip, quality, miniplayer, main, and the DOM parts of ui) has no unit tests (no jsdom dependency); it is verified by `e2e/e2e.py` in Task 14. Pure helpers in ui, gesture and frame are unit-tested with fake objects.

---

### Task 1: Scaffold + build pipeline

**Files:**
- Create: `package.json`, `.gitignore`, `scripts/header.mjs`, `build.mjs`, `src/main.js` (placeholder), `test/header.test.js`

- [ ] **Step 1: Create `package.json`**

```json
{
  "name": "clean-tube",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "build": "node build.mjs",
    "test": "node --test"
  },
  "devDependencies": {
    "esbuild": "^0.25.0"
  }
}
```

- [ ] **Step 2: Create `.gitignore`**

```
node_modules/
```

- [ ] **Step 3: Install esbuild**

Run: `npm install`
Expected: `added 2 packages` (or similar), `package-lock.json` created, no errors.

- [ ] **Step 4: Write failing test `test/header.test.js`**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { header, CONFIG_BLOCK, RAW } from '../scripts/header.mjs';

test('header has required userscript keys', () => {
  const h = header('1.2.3');
  assert.match(h, /^\/\/ ==UserScript==\n/);
  assert.match(h, /\/\/ ==\/UserScript==\n$/);
  assert.match(h, /@version\s+1\.2\.3\n/);
  assert.match(h, /@match\s+\*:\/\/m\.youtube\.com\/\*\n/);
  assert.match(h, /@run-at\s+document-start\n/);
  assert.match(h, /@inject-into\s+page\n/);
  assert.match(h, /@grant\s+none\n/);
  assert.ok(h.includes(`@updateURL    ${RAW}/clean-tube.meta.js`));
  assert.ok(h.includes(`@downloadURL  ${RAW}/clean-tube.user.js`));
  assert.ok(!h.includes('@noframes'));
});

test('config block defines CT_CONFIG with all flags', () => {
  assert.match(CONFIG_BLOCK, /var CT_CONFIG = \{/);
  for (const k of ['hideShorts', 'sponsorBlock', 'maxQuality', 'autoPip', 'miniPlayer']) {
    assert.ok(CONFIG_BLOCK.includes(k), k);
  }
});
```

- [ ] **Step 5: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `Cannot find module '.../scripts/header.mjs'`.

- [ ] **Step 6: Create `scripts/header.mjs`**

```js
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
```

- [ ] **Step 7: Run test to verify it passes**

Run: `npm test`
Expected: PASS, 2 tests.

- [ ] **Step 8: Create placeholder `src/main.js`**

```js
console.log('[clean-tube] loaded');
```

- [ ] **Step 9: Create `build.mjs`**

```js
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { header, CONFIG_BLOCK } from './scripts/header.mjs';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));

const result = await build({
  entryPoints: ['src/main.js'],
  bundle: true,
  format: 'iife',
  target: 'safari15',
  write: false,
  legalComments: 'none',
});

mkdirSync('dist', { recursive: true });
const head = header(version);
writeFileSync('dist/clean-tube.user.js', head + CONFIG_BLOCK + result.outputFiles[0].text);
writeFileSync('dist/clean-tube.meta.js', head);
console.log(`built clean-tube ${version}`);
```

- [ ] **Step 10: Build and inspect**

Run: `npm run build && head -n 22 dist/clean-tube.user.js && cat dist/clean-tube.meta.js | wc -l`
Expected: `built clean-tube 1.0.0`; header lines, then `var CT_CONFIG = {`; meta file 13 lines.

- [ ] **Step 11: Commit**

```bash
git add package.json package-lock.json .gitignore scripts/header.mjs build.mjs src/main.js test/header.test.js dist/
git commit -m "chore: scaffold build pipeline with userscript header"
```

---

### Task 2: GitHub repo + iPhone smoke test (CHECKPOINT — needs user)

Purpose: prove on the real iPhone, before building everything, that Userscripts page injection works under m.youtube.com's Trusted Types CSP and that our hooks install before YouTube's scripts. If this fails, stop and re-plan.

**Files:**
- Create: `smoke/smoke.user.js`

- [ ] **Step 1: Create `smoke/smoke.user.js`**

```js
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
```

- [ ] **Step 2: Commit**

```bash
git add smoke/smoke.user.js
git commit -m "test: add iPhone smoke-test userscript"
```

- [ ] **Step 3: USER ACTION — create the public GitHub repo**

Ask the user to open https://github.com/new and create **public**, **empty** repo `clean-tube` under `csavvas1` (no README, no .gitignore, no license). `gh` is not installed on this PC. Wait for confirmation.

- [ ] **Step 4: Push**

```bash
git remote add origin https://github.com/csavvas1/clean-tube.git
git push -u origin main
```
Expected: `branch 'main' set up to track 'origin/main'`. (Git credentials are cached on this PC.)

- [ ] **Step 5: USER ACTION — run smoke test on iPhone**

Give the user these steps:
1. App Store → install **Userscripts** (by Justin Wasack / quoid). Open it once and pick a scripts folder (e.g. iCloud Drive → Userscripts).
2. Settings → Apps → Safari → Extensions → Userscripts → On, and set "All Websites" (or m.youtube.com) to **Allow**.
3. In Safari open `https://raw.githubusercontent.com/csavvas1/clean-tube/main/smoke/smoke.user.js` → tap the puzzle-piece/extension icon in the address bar → Userscripts → **Install**.
4. Open `https://m.youtube.com/watch?v=dQw4w9WgXcQ`, wait ~3 s, screenshot the red bar at the top.

Pass criteria: `early=true trap=true` and `parse=` > 0. (`ads=true` means the video carried ad data — good, confirms the trap sees it.)
- If the bar never appears → injection is blocked; stop and re-plan (fallback: `@inject-into content` + script-element injection is NOT possible under Trusted Types, so investigate Userscripts settings first).
- If `early=false` or `trap=false` → hooks run too late; stop and re-plan (prune via JSON.parse/fetch only; rely more on `adskip.js`).

- [ ] **Step 6: USER ACTION — remove smoke script**

After reporting, user deletes "Clean Tube Smoke Test" in the Userscripts app (it would conflict with the real script).

---

### Task 3: Config + utilities

**Files:**
- Create: `src/config.js`, `src/util.js`, `test/config.test.js`, `test/util.test.js`

- [ ] **Step 1: Write failing tests**

`test/config.test.js`:
```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, loadConfig } from '../src/config.js';

test('defaults when nothing given', () => {
  assert.deepEqual(loadConfig(undefined), DEFAULTS);
  assert.deepEqual(loadConfig(null), DEFAULTS);
  assert.deepEqual(loadConfig('junk'), DEFAULTS);
});

test('user values override defaults, unknown keys ignored', () => {
  const c = loadConfig({ hideShorts: true, miniPlayer: false, bogus: 1 });
  assert.equal(c.hideShorts, true);
  assert.equal(c.miniPlayer, false);
  assert.equal(c.sponsorBlock, true);
  assert.equal('bogus' in c, false);
});

test('non-boolean values ignored', () => {
  assert.equal(loadConfig({ sponsorBlock: 'no' }).sponsorBlock, true);
});
```

`test/util.test.js`:
```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { currentVideoId, waitFor, safe } from '../src/util.js';

test('currentVideoId reads v param', () => {
  assert.equal(currentVideoId({ pathname: '/watch', search: '?v=dQw4w9WgXcQ&t=3' }), 'dQw4w9WgXcQ');
  assert.equal(currentVideoId({ pathname: '/results', search: '?search_query=x' }), null);
  assert.equal(currentVideoId({ pathname: '/shorts/abc123', search: '' }), null);
});

test('waitFor resolves with first truthy value', async () => {
  let n = 0;
  const v = await waitFor(() => (++n >= 3 ? 'ok' : null), 1000, 5);
  assert.equal(v, 'ok');
});

test('waitFor resolves null on timeout', async () => {
  assert.equal(await waitFor(() => null, 30, 5), null);
});

test('waitFor treats throwing fn as falsy', async () => {
  assert.equal(await waitFor(() => { throw new Error('x'); }, 30, 5), null);
});

test('safe swallows errors', () => {
  const orig = console.warn; console.warn = () => {};
  try {
    assert.equal(safe('t', () => { throw new Error('boom'); }), undefined);
    assert.equal(safe('t', () => 5), 5);
  } finally { console.warn = orig; }
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test`
Expected: FAIL — cannot find `src/config.js` / `src/util.js`.

- [ ] **Step 3: Create `src/config.js`**

```js
export const DEFAULTS = Object.freeze({
  hideShorts: false,
  sponsorBlock: true,
  maxQuality: true,
  autoPip: true,
  miniPlayer: true,
});

export function loadConfig(raw) {
  const out = { ...DEFAULTS };
  if (raw && typeof raw === 'object') {
    for (const k of Object.keys(DEFAULTS)) {
      if (typeof raw[k] === 'boolean') out[k] = raw[k];
    }
  }
  return out;
}
```

- [ ] **Step 4: Create `src/util.js`**

```js
export function safe(name, fn) {
  try { return fn(); } catch (e) { console.warn('[clean-tube]', name, e); }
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
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `npm test`
Expected: PASS (header 2 + config 3 + util 5).

- [ ] **Step 6: Commit**

```bash
git add src/config.js src/util.js test/config.test.js test/util.test.js
git commit -m "feat: add config loader and DOM utilities"
```

---

### Task 4: `pruneAds` (core)

**Files:**
- Create: `src/prune.js`, `test/prune.test.js`

Shapes mirror the real `ytInitialPlayerResponse` for `dQw4w9WgXcQ` (top-level `adPlacements`, `playerAds`, `adBreakHeartbeatParams`, `adSlots`) and m.youtube.com feed/watch-next arrays (`itemSectionRenderer.contents[]`, `richItemRenderer.content`).

- [ ] **Step 1: Write failing test `test/prune.test.js`**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pruneAds, hasAdText, AD_KEYS, AD_RENDERERS } from '../src/prune.js';

const playerResponse = () => ({
  responseContext: { serviceTrackingParams: [] },
  playabilityStatus: { status: 'OK' },
  streamingData: { expiresInSeconds: '21540', adaptiveFormats: [{ itag: 137 }] },
  videoDetails: { videoId: 'dQw4w9WgXcQ', title: 'Never Gonna Give You Up', author: 'Rick Astley' },
  adPlacements: [{ adPlacementRenderer: { config: { adPlacementConfig: { kind: 'AD_PLACEMENT_KIND_START' } } } }],
  playerAds: [{ playerLegacyDesktopWatchAdsRenderer: { playerAdParams: {} } }],
  adBreakHeartbeatParams: 'Q0FBJTNE',
  adSlots: [{ adSlotRenderer: { adSlotMetadata: {} } }],
});

const watchNext = () => ({
  contents: { singleColumnWatchNextResults: { results: { results: { contents: [
    { itemSectionRenderer: { contents: [
      { adSlotRenderer: { fulfillmentContent: {} } },
      { videoWithContextRenderer: { videoId: 'aaa' } },
      { compactPromotedVideoRenderer: { videoId: 'promo' } },
      { videoWithContextRenderer: { videoId: 'bbb' } },
    ] } },
  ] } } } },
});

const homeFeed = () => ({
  contents: { richGridRenderer: { contents: [
    { richItemRenderer: { content: { adSlotRenderer: {} } } },
    { richItemRenderer: { content: { videoRenderer: { videoId: 'ccc' } } } },
    { richItemRenderer: { content: { promotedSparklesWebRenderer: {} } } },
    { promotedVideoRenderer: {} },
  ] } },
});

test('removes top-level ad keys, keeps content', () => {
  const r = pruneAds(playerResponse());
  for (const k of AD_KEYS) assert.equal(k in r, false, k);
  assert.equal(r.videoDetails.videoId, 'dQw4w9WgXcQ');
  assert.equal(r.streamingData.adaptiveFormats[0].itag, 137);
  assert.equal(r.playabilityStatus.status, 'OK');
});

test('removes ad renderers from nested arrays', () => {
  const r = pruneAds(watchNext());
  const items = r.contents.singleColumnWatchNextResults.results.results.contents[0].itemSectionRenderer.contents;
  assert.deepEqual(items.map((i) => i.videoWithContextRenderer.videoId), ['aaa', 'bbb']);
});

test('removes richItemRenderer-wrapped ads', () => {
  const items = pruneAds(homeFeed()).contents.richGridRenderer.contents;
  assert.equal(items.length, 1);
  assert.equal(items[0].richItemRenderer.content.videoRenderer.videoId, 'ccc');
});

test('mutates in place and returns same reference', () => {
  const o = playerResponse();
  assert.equal(pruneAds(o), o);
});

test('no-op on clean object', () => {
  const clean = { a: 1, b: [{ videoRenderer: { videoId: 'x' } }], c: { d: 'adPlacements' } };
  const copy = structuredClone(clean);
  assert.deepEqual(pruneAds(clean), copy);
});

test('never throws on odd input, handles cycles', () => {
  for (const v of [null, undefined, 0, '', 'str', 42, true, [], [null, 1, 'x'], Object.create(null)]) {
    assert.doesNotThrow(() => pruneAds(v));
  }
  const cyc = { a: {} }; cyc.a.self = cyc; cyc.adSlots = [];
  assert.doesNotThrow(() => pruneAds(cyc));
  assert.equal('adSlots' in cyc, false);
});

test('hasAdText detects quoted ad keys only', () => {
  assert.equal(hasAdText('{"adPlacements":[]}'), true);
  assert.equal(hasAdText('{"x":{"compactPromotedVideoRenderer":{}}}'), true);
  assert.equal(hasAdText('{"title":"my adPlacements video"}'), false);
  assert.equal(hasAdText('{"a":1}'), false);
  assert.equal(hasAdText(null), false);
  assert.ok(AD_RENDERERS.size >= 4);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/prune.test.js`
Expected: FAIL — cannot find `src/prune.js`.

- [ ] **Step 3: Create `src/prune.js`**

```js
export const AD_KEYS = ['adPlacements', 'adSlots', 'playerAds', 'adBreakHeartbeatParams'];

export const AD_RENDERERS = new Set([
  'adSlotRenderer',
  'promotedSparklesWebRenderer',
  'promotedVideoRenderer',
  'compactPromotedVideoRenderer',
]);

const AD_TEXT = new RegExp('"(' + [...AD_KEYS, ...AD_RENDERERS].join('|') + ')"');

export function hasAdText(str) {
  return typeof str === 'string' && AD_TEXT.test(str);
}

function hasAdRenderer(o) {
  if (!o || typeof o !== 'object') return false;
  for (const k of Object.keys(o)) if (AD_RENDERERS.has(k)) return true;
  return false;
}

function isAdItem(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return false;
  return hasAdRenderer(x) || hasAdRenderer(x.richItemRenderer && x.richItemRenderer.content);
}

export function pruneAds(root) {
  if (!root || typeof root !== 'object') return root;
  const seen = new WeakSet();
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object' || seen.has(node)) continue;
    seen.add(node);
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) {
        if (isAdItem(node[i])) node.splice(i, 1);
        else if (node[i] && typeof node[i] === 'object') stack.push(node[i]);
      }
    } else {
      for (const k of AD_KEYS) if (k in node) delete node[k];
      for (const k of Object.keys(node)) {
        const v = node[k];
        if (v && typeof v === 'object') stack.push(v);
      }
    }
  }
  return root;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/prune.test.js`
Expected: PASS, 7 tests.

- [ ] **Step 5: Commit**

```bash
git add src/prune.js test/prune.test.js
git commit -m "feat: add pruneAds to strip ad data from YouTube JSON"
```

---

### Task 5: Prune hooks

**Files:**
- Create: `src/hooks.js`, `test/hooks.test.js`

`installHooks(win)` takes the window as a parameter so tests use a fake window (never pass Node's real `globalThis` — it would patch the test runner's `JSON`).

- [ ] **Step 1: Write failing test `test/hooks.test.js`**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installHooks } from '../src/hooks.js';

function fakeWin() {
  class Response {
    constructor(body) { this.body = body; }
    json() { return Promise.resolve(JSON.parse(this.body)); }
  }
  return { JSON: { parse: JSON.parse, stringify: JSON.stringify }, Response };
}

const AD = JSON.stringify({ videoDetails: { videoId: 'x' }, adPlacements: [1], playerAds: [2] });

test('JSON.parse hook prunes ad keys', () => {
  const w = fakeWin(); installHooks(w);
  const r = w.JSON.parse(AD);
  assert.equal(r.videoDetails.videoId, 'x');
  assert.equal('adPlacements' in r, false);
  assert.equal('playerAds' in r, false);
});

test('JSON.parse hook keeps reviver and error behaviour', () => {
  const w = fakeWin(); installHooks(w);
  assert.deepEqual(w.JSON.parse('{"a":1}', (k, v) => (k === 'a' ? 2 : v)), { a: 2 });
  assert.throws(() => w.JSON.parse('{bad'), SyntaxError);
});

test('Response.prototype.json hook prunes', async () => {
  const w = fakeWin(); installHooks(w);
  const r = await new w.Response(AD).json();
  assert.equal('adPlacements' in r, false);
  assert.equal(r.videoDetails.videoId, 'x');
});

test('setter trap handles null-then-object ytInitialPlayerResponse', () => {
  const w = fakeWin(); installHooks(w);
  w.ytInitialPlayerResponse = null;
  assert.equal(w.ytInitialPlayerResponse, null);
  w.ytInitialPlayerResponse = { videoDetails: { videoId: 'y' }, adPlacements: [1] };
  assert.equal('adPlacements' in w.ytInitialPlayerResponse, false);
  assert.equal(w.ytInitialPlayerResponse.videoDetails.videoId, 'y');
});

test('setter trap prunes ytInitialData', () => {
  const w = fakeWin(); installHooks(w);
  w.ytInitialData = { contents: [{ adSlotRenderer: {} }, { videoRenderer: {} }] };
  assert.equal(w.ytInitialData.contents.length, 1);
});

test('pre-existing value is pruned when hooks install late', () => {
  const w = fakeWin();
  w.ytInitialPlayerResponse = { adSlots: [], n: 1 };
  installHooks(w);
  assert.equal('adSlots' in w.ytInitialPlayerResponse, false);
  assert.equal(w.ytInitialPlayerResponse.n, 1);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/hooks.test.js`
Expected: FAIL — cannot find `src/hooks.js`.

- [ ] **Step 3: Create `src/hooks.js`**

```js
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
```

- [ ] **Step 4: Run all tests**

Run: `npm test`
Expected: PASS, all suites.

- [ ] **Step 5: Commit**

```bash
git add src/hooks.js test/hooks.test.js
git commit -m "feat: hook JSON.parse, Response.json and ytInitial* to prune ads"
```

---

### Task 6: Background playback + Media Session

**Files:**
- Create: `src/background.js`

No unit test (DOM-only); verified by e2e check (c) in Task 14.

Behaviour: YouTube must never see the page as hidden. Our capture-phase listeners on `window` are registered at `document-start`, before YouTube's, so `stopImmediatePropagation` blocks YouTube's handlers. Separately, if iOS itself pauses the `<video>` within 2 s of the page really going hidden, we call `play()` once (best effort — iOS may still refuse; lock-screen controls then let the user resume).

- [ ] **Step 1: Create `src/background.js`**

```js
import { player } from './util.js';

let realHiddenAt = 0;

export function installVisibilityOverride(win) {
  const doc = win.document;
  const desc = Object.getOwnPropertyDescriptor(win.Document.prototype, 'hidden');
  const realHidden = () => (desc && desc.get ? desc.get.call(doc) : false);

  const force = (name, value) => {
    try { Object.defineProperty(doc, name, { configurable: true, get: () => value }); } catch (e) { /* ignore */ }
  };
  force('hidden', false);
  force('webkitHidden', false);
  force('visibilityState', 'visible');
  force('webkitVisibilityState', 'visible');
  try { doc.hasFocus = () => true; } catch (e) { /* ignore */ }

  const swallow = (e) => {
    if (e.type !== 'blur' && realHidden()) realHiddenAt = Date.now();
    if (e.type === 'blur' && e.target !== win) return;
    e.stopImmediatePropagation();
  };
  for (const t of ['visibilitychange', 'webkitvisibilitychange', 'blur', 'pagehide']) {
    win.addEventListener(t, swallow, true);
  }

  doc.addEventListener('pause', (e) => {
    const v = e.target;
    if (v && v.tagName === 'VIDEO' && Date.now() - realHiddenAt < 2000) {
      v.play().catch(() => {});
    }
  }, true);
}

export function setupMediaSession(video, videoId) {
  const ms = navigator.mediaSession;
  if (!ms || !video) return;
  const p = player();
  const data = (p && p.getVideoData && p.getVideoData()) || {};
  ms.metadata = new MediaMetadata({
    title: data.title || document.title.replace(/ - YouTube$/, ''),
    artist: data.author || '',
    artwork: [{ src: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`, sizes: '480x360', type: 'image/jpeg' }],
  });
  const set = (action, fn) => { try { ms.setActionHandler(action, fn); } catch (e) { /* unsupported */ } };
  set('play', () => video.play());
  set('pause', () => video.pause());
  set('seekbackward', (d) => { video.currentTime = Math.max(0, video.currentTime - ((d && d.seekOffset) || 10)); });
  set('seekforward', (d) => { video.currentTime = Math.min(video.duration || Infinity, video.currentTime + ((d && d.seekOffset) || 10)); });
  set('seekto', (d) => { if (d && typeof d.seekTime === 'number') video.currentTime = d.seekTime; });
}
```

- [ ] **Step 2: Verify it bundles**

Temporarily replace `src/main.js` content with:
```js
import { installVisibilityOverride } from './background.js';
installVisibilityOverride(window);
```
Run: `npm run build`
Expected: `built clean-tube 1.0.0`, no esbuild errors. (main.js is rewritten properly in Task 13.)

- [ ] **Step 3: Commit**

```bash
git add src/background.js src/main.js
git commit -m "feat: keep playback alive when hidden + lock-screen media controls"
```

---

### Task 7: Ad-skip fallback

**Files:**
- Create: `src/adskip.js`

For ads that slip past pruning (e.g. server-stitched). Polls every 300 ms (cheap; MutationObserver on class churn is noisier).

- [ ] **Step 1: Create `src/adskip.js`**

```js
import { player, findVideo } from './util.js';

const SKIP_SELECTORS = [
  '.ytp-ad-skip-button',
  '.ytp-ad-skip-button-modern',
  '.ytp-skip-ad-button',
  '.ytp-ad-skip-button-container button',
].join(',');

let timer = null;

export function startAdSkip() {
  if (timer) return;
  let wasMuted = null;
  timer = setInterval(() => {
    const p = player();
    const v = findVideo();
    if (!p || !v) return;
    if (p.classList.contains('ad-showing')) {
      if (wasMuted === null) wasMuted = v.muted;
      v.muted = true;
      if (isFinite(v.duration) && v.duration > 0 && v.currentTime < v.duration - 0.2) {
        v.currentTime = v.duration - 0.1;
      }
      const btn = p.querySelector(SKIP_SELECTORS);
      if (btn) btn.click();
    } else if (wasMuted !== null) {
      v.muted = wasMuted;
      wasMuted = null;
    }
  }, 300);
}
```

- [ ] **Step 2: Verify it bundles**

Run: `npx esbuild src/adskip.js --bundle --format=iife > /dev/null && echo OK`
Expected: `OK`

- [ ] **Step 3: Commit**

```bash
git add src/adskip.js
git commit -m "feat: fast-skip fallback for ads that slip through"
```

---

### Task 8: PiP + player buttons

**Files:**
- Create: `src/pip.js`

Adds two small buttons in the player's top-right corner: **PiP** and **⌄** (dock to mini player — a tap alternative to the swipe). `installButtons` is idempotent (re-called after every navigation).

- [ ] **Step 1: Create `src/pip.js`**

```js
import { el } from './util.js';

export function enablePip(video, auto) {
  if (!video) return;
  video.removeAttribute('disablepictureinpicture');
  video.disablePictureInPicture = false;
  if (auto) {
    video.setAttribute('autopictureinpicture', '');
    video.autoPictureInPicture = true;
  }
  video.setAttribute('playsinline', '');
}

export function togglePip(video) {
  if (!video) return;
  if (typeof video.webkitSetPresentationMode === 'function') {
    const mode = video.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture';
    video.webkitSetPresentationMode(mode);
  } else if (document.pictureInPictureElement) {
    document.exitPictureInPicture().catch(() => {});
  } else if (video.requestPictureInPicture) {
    video.requestPictureInPicture().catch(() => {});
  }
}

export function installButtons({ getVideo, onDock, showDock }) {
  const host = document.getElementById('player-container-id');
  if (!host || host.querySelector('#ct-buttons')) return;
  const wrap = el('div', { id: 'ct-buttons' });
  const pipBtn = el('button', { id: 'ct-pip', type: 'button', 'aria-label': 'Picture in picture' }, 'PiP');
  pipBtn.addEventListener('click', (e) => { e.stopPropagation(); togglePip(getVideo()); });
  wrap.appendChild(pipBtn);
  if (showDock) {
    const dockBtn = el('button', { id: 'ct-dock-btn', type: 'button', 'aria-label': 'Mini player' }, '⌄');
    dockBtn.addEventListener('click', (e) => { e.stopPropagation(); onDock(); });
    wrap.appendChild(dockBtn);
  }
  host.appendChild(wrap);
}
```

(Button styling lives in `UI_CSS`, Task 11.)

- [ ] **Step 2: Verify it bundles**

Run: `npx esbuild src/pip.js --bundle --format=iife > /dev/null && echo OK`
Expected: `OK`

- [ ] **Step 3: Commit**

```bash
git add src/pip.js
git commit -m "feat: enable auto-PiP and add PiP/mini-player buttons"
```

---

### Task 9: Max quality

**Files:**
- Create: `src/quality.js`

- [ ] **Step 1: Create `src/quality.js`**

```js
import { player, waitFor } from './util.js';

export function applyMaxQuality() {
  const p = player();
  if (!p || !p.getAvailableQualityLevels) return false;
  const levels = p.getAvailableQualityLevels().filter((q) => q !== 'auto');
  if (!levels.length) return false;
  const best = levels[0];
  if (p.setPlaybackQualityRange) p.setPlaybackQualityRange(best, best);
  if (p.setPlaybackQuality) p.setPlaybackQuality(best);
  return true;
}

export function maxQuality() {
  return waitFor(applyMaxQuality, 15000, 500);
}
```

- [ ] **Step 2: Verify it bundles**

Run: `npx esbuild src/quality.js --bundle --format=iife > /dev/null && echo OK`
Expected: `OK`

- [ ] **Step 3: Commit**

```bash
git add src/quality.js
git commit -m "feat: request highest available quality per video"
```

---

### Task 10: SponsorBlock

**Files:**
- Create: `src/sponsorblock.js`, `test/sponsorblock.test.js`

API: `GET https://sponsor.ajay.app/api/skipSegments?videoID=<id>&categories=["sponsor","selfpromo","interaction"]` → `200` JSON array `[{ segment:[start,end], category, UUID, actionType }]`, or `404` when none.

- [ ] **Step 1: Write failing test `test/sponsorblock.test.js`**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { segmentUrl, parseSegments, skipTarget, CATEGORIES } from '../src/sponsorblock.js';

test('segmentUrl encodes id and categories', () => {
  const u = new URL(segmentUrl('dQw4w9WgXcQ'));
  assert.equal(u.origin + u.pathname, 'https://sponsor.ajay.app/api/skipSegments');
  assert.equal(u.searchParams.get('videoID'), 'dQw4w9WgXcQ');
  assert.deepEqual(JSON.parse(u.searchParams.get('categories')), CATEGORIES);
});

test('parseSegments keeps valid skip segments sorted', () => {
  const raw = [
    { segment: [100, 130], category: 'sponsor', actionType: 'skip' },
    { segment: [10, 20], category: 'selfpromo' },
    { segment: [50, 40], category: 'sponsor' },
    { segment: [60, 70], category: 'sponsor', actionType: 'mute' },
    { segment: ['x', 5] },
    null,
  ];
  assert.deepEqual(parseSegments(raw), [[10, 20], [100, 130]]);
});

test('parseSegments tolerates non-array', () => {
  assert.deepEqual(parseSegments(null), []);
  assert.deepEqual(parseSegments({ message: 'Not Found' }), []);
});

test('skipTarget returns segment end when inside a segment', () => {
  const segs = [[10, 20], [100, 130]];
  assert.equal(skipTarget(5, segs), null);
  assert.equal(skipTarget(10.2, segs), 20);
  assert.equal(skipTarget(19.95, segs), null);
  assert.equal(skipTarget(115, segs), 130);
  assert.equal(skipTarget(131, segs), null);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/sponsorblock.test.js`
Expected: FAIL — cannot find `src/sponsorblock.js`.

- [ ] **Step 3: Create `src/sponsorblock.js`**

```js
export const CATEGORIES = ['sponsor', 'selfpromo', 'interaction'];

export function segmentUrl(videoId) {
  const q = new URLSearchParams({ videoID: videoId, categories: JSON.stringify(CATEGORIES) });
  return `https://sponsor.ajay.app/api/skipSegments?${q}`;
}

export function parseSegments(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((s) => s && (!s.actionType || s.actionType === 'skip') && Array.isArray(s.segment))
    .map((s) => s.segment)
    .filter(([a, b]) => typeof a === 'number' && typeof b === 'number' && b > a)
    .sort((x, y) => x[0] - y[0]);
}

export function skipTarget(t, segments) {
  for (const [a, b] of segments) {
    if (t >= a && t < b - 0.1) return b;
  }
  return null;
}

let detach = null;

export async function attachSponsorBlock(video, videoId) {
  if (detach) { detach(); detach = null; }
  if (!video || !videoId) return;
  let segments = [];
  try {
    const res = await fetch(segmentUrl(videoId));
    if (res.ok) segments = parseSegments(await res.json());
  } catch (e) { return; }
  if (!segments.length) return;
  const onTime = () => {
    const to = skipTarget(video.currentTime, segments);
    if (to != null) video.currentTime = to;
  };
  video.addEventListener('timeupdate', onTime);
  detach = () => video.removeEventListener('timeupdate', onTime);
}
```

- [ ] **Step 4: Run all tests**

Run: `npm test`
Expected: PASS, all suites.

- [ ] **Step 5: Commit**

```bash
git add src/sponsorblock.js test/sponsorblock.test.js
git commit -m "feat: auto-skip SponsorBlock segments"
```

---

### Task 11: UI clean-up CSS

**Files:**
- Create: `src/ui.js`, `test/ui.test.js`

Hides upsells, promo banners and leftover ad containers; styles the `#ct-buttons` from Task 8; optionally hides Shorts. CSS only (no DOM removal) so YouTube's own scripts never break on missing nodes.

- [ ] **Step 1: Write the failing test `test/ui.test.js`**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UI_CSS, SHORTS_CSS, buildCss } from '../src/ui.js';

test('UI_CSS hides upsells and ad containers', () => {
  for (const sel of ['ytm-mealbar-promo-renderer', 'ytm-statement-banner-renderer', 'ytm-promoted-sparkles-web-renderer', 'ytm-companion-ad-renderer', '.ytp-ad-module']) {
    assert.ok(UI_CSS.includes(sel), sel);
  }
  assert.match(UI_CSS, /display:\s*none\s*!important/);
});

test('UI_CSS styles the player buttons', () => {
  assert.ok(UI_CSS.includes('#ct-buttons'));
  assert.ok(UI_CSS.includes('#ct-pip'));
  assert.ok(UI_CSS.includes('#ct-dock-btn'));
});

test('SHORTS_CSS targets shorts shelves and links', () => {
  assert.ok(SHORTS_CSS.includes('ytm-reel-shelf-renderer'));
  assert.ok(SHORTS_CSS.includes('a[href^="/shorts"]'));
});

test('buildCss adds shorts rules only when hideShorts is on', () => {
  assert.equal(buildCss({ hideShorts: false }), UI_CSS);
  assert.equal(buildCss({ hideShorts: true }), UI_CSS + SHORTS_CSS);
  assert.equal(buildCss({}), UI_CSS);
});

test('no HTML injection APIs in ui.js', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/ui.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /innerHTML|outerHTML|insertAdjacentHTML/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/ui.test.js`
Expected: FAIL — cannot find `src/ui.js`.

- [ ] **Step 3: Create `src/ui.js`**

```js
import { addStyle } from './util.js';

const HIDE = [
  'ytm-mealbar-promo-renderer',
  'ytm-statement-banner-renderer',
  'ytm-promoted-sparkles-web-renderer',
  'ytm-promoted-video-renderer',
  'ytm-companion-ad-renderer',
  'ytm-ad-slot-renderer',
  'ad-slot-renderer',
  'ytm-paid-content-overlay-renderer',
  'ytm-engagement-panel-section-list-renderer[target-id="engagement-panel-ads"]',
  '.ytp-ad-module',
  '.ytp-ad-overlay-container',
  '.ad-container',
  '.upsell-dialog-renderer',
  'ytm-upsell-dialog-renderer',
];

export const UI_CSS = `
${HIDE.join(',\n')} { display: none !important; }
#ct-buttons { position: absolute; top: 8px; right: 8px; z-index: 60; display: flex; gap: 6px; }
#ct-pip, #ct-dock-btn {
  min-width: 36px; height: 30px; padding: 0 8px; border: 0; border-radius: 15px;
  background: rgba(0,0,0,.55); color: #fff; font: 600 13px/30px -apple-system, system-ui, sans-serif;
  -webkit-tap-highlight-color: transparent; cursor: pointer;
}
`;

export const SHORTS_CSS = `
ytm-reel-shelf-renderer,
ytm-shorts-lockup-view-model,
ytm-rich-section-renderer:has(ytm-shorts-lockup-view-model),
ytm-pivot-bar-item-renderer:has(.pivot-shorts),
ytm-video-with-context-renderer:has(a[href^="/shorts"]),
ytm-compact-video-renderer:has(a[href^="/shorts"]) { display: none !important; }
`;

export function buildCss(config) {
  return config && config.hideShorts ? UI_CSS + SHORTS_CSS : UI_CSS;
}

export function installUi(config) {
  addStyle(buildCss(config), 'ct-ui');
}
```

- [ ] **Step 4: Run all tests**

Run: `npm test`
Expected: PASS, all suites.

- [ ] **Step 5: Commit**

```bash
git add src/ui.js test/ui.test.js
git commit -m "feat: hide upsells/ad containers, style buttons, optional Shorts hiding"
```

---

### Task 12: Swipe gestures

**Files:**
- Create: `src/gesture.js`, `test/gesture.test.js`

`classifySwipe(dx, dy, ms)` is pure: `'down'` if `dy >= 80` and `|dy| > 1.5·|dx|`; `'side'` if `|dx| >= 80` and `|dx| > 1.5·|dy|`; otherwise `null`. Swipes slower than 800 ms are ignored (that is a drag/scroll, not a flick). Upward swipes are never classified. `attachSwipe` is idempotent per target: calling it again on the same element only swaps the handlers (main.js re-calls it after every navigation).

- [ ] **Step 1: Write the failing test `test/gesture.test.js`**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifySwipe, attachSwipe } from '../src/gesture.js';

test('classifySwipe: down', () => {
  assert.equal(classifySwipe(0, 120, 200), 'down');
  assert.equal(classifySwipe(30, 100, 300), 'down');
});

test('classifySwipe: side (both directions)', () => {
  assert.equal(classifySwipe(120, 0, 200), 'side');
  assert.equal(classifySwipe(-120, 20, 200), 'side');
});

test('classifySwipe: rejects short, diagonal, upward and slow swipes', () => {
  assert.equal(classifySwipe(0, 50, 200), null);
  assert.equal(classifySwipe(90, 90, 200), null);
  assert.equal(classifySwipe(0, -150, 200), null);
  assert.equal(classifySwipe(0, 150, 1200), null);
});

function fakeTarget() {
  const ls = {};
  return {
    ls,
    addEventListener(t, fn, opts) { (ls[t] ||= []).push({ fn, opts }); },
    fire(t, e) { for (const { fn } of ls[t] || []) fn(e); },
  };
}
const touch = (x, y) => ({ clientX: x, clientY: y });

test('attachSwipe: passive touch listeners, fires onDown / onSide', () => {
  const t = fakeTarget();
  const calls = [];
  attachSwipe(t, { onDown: () => calls.push('down'), onSide: () => calls.push('side') });
  assert.equal(t.ls.touchstart.length, 1);
  assert.equal(t.ls.touchend.length, 1);
  assert.equal(t.ls.touchstart[0].opts.passive, true);

  t.fire('touchstart', { touches: [touch(100, 100)] });
  t.fire('touchend', { changedTouches: [touch(105, 260)] });
  t.fire('touchstart', { touches: [touch(100, 100)] });
  t.fire('touchend', { changedTouches: [touch(260, 110)] });
  t.fire('touchstart', { touches: [touch(100, 100)] });
  t.fire('touchend', { changedTouches: [touch(102, 110)] });
  assert.deepEqual(calls, ['down', 'side']);
});

test('attachSwipe: ignores multi-touch and missing handlers', () => {
  const t = fakeTarget();
  const calls = [];
  attachSwipe(t, { onSide: () => calls.push('side') });
  t.fire('touchstart', { touches: [touch(0, 0), touch(50, 50)] });
  t.fire('touchend', { changedTouches: [touch(200, 0)] });
  t.fire('touchstart', { touches: [touch(100, 100)] });
  t.fire('touchend', { changedTouches: [touch(100, 300)] });
  assert.deepEqual(calls, []);
});

test('attachSwipe: second call swaps handlers without adding listeners', () => {
  const t = fakeTarget();
  const calls = [];
  attachSwipe(t, { onDown: () => calls.push('old') });
  attachSwipe(t, { onDown: () => calls.push('new') });
  assert.equal(t.ls.touchstart.length, 1);
  t.fire('touchstart', { touches: [touch(0, 0)] });
  t.fire('touchend', { changedTouches: [touch(0, 200)] });
  assert.deepEqual(calls, ['new']);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/gesture.test.js`
Expected: FAIL — cannot find `src/gesture.js`.

- [ ] **Step 3: Create `src/gesture.js`**

```js
const MIN = 80;
const RATIO = 1.5;
const MAX_MS = 800;

export function classifySwipe(dx, dy, ms) {
  if (ms > MAX_MS) return null;
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (dy >= MIN && ay > RATIO * ax) return 'down';
  if (ax >= MIN && ax > RATIO * ay) return 'side';
  return null;
}

const handlers = new WeakMap();

export function attachSwipe(target, { onDown, onSide } = {}) {
  if (!target) return;
  const had = handlers.has(target);
  handlers.set(target, { onDown, onSide });
  if (had) return;

  let start = null;
  target.addEventListener('touchstart', (e) => {
    start = e.touches && e.touches.length === 1
      ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() }
      : null;
  }, { passive: true });

  target.addEventListener('touchend', (e) => {
    const s = start;
    start = null;
    const end = e.changedTouches && e.changedTouches[0];
    if (!s || !end) return;
    const kind = classifySwipe(end.clientX - s.x, end.clientY - s.y, Date.now() - s.t);
    const h = handlers.get(target) || {};
    if (kind === 'down' && h.onDown) h.onDown();
    else if (kind === 'side' && h.onSide) h.onSide();
  }, { passive: true });
}
```

- [ ] **Step 4: Run all tests**

Run: `npm test`
Expected: PASS, all suites.

- [ ] **Step 5: Commit**

```bash
git add src/gesture.js test/gesture.test.js
git commit -m "feat: swipe classifier + idempotent attachSwipe"
```

---

### Task 13: Mini player (frame mode + dock) and main wiring

**Files:**
- Create: `src/frame.js`, `test/frame.test.js`, `src/miniplayer.js`
- Modify: `src/main.js` (full rewrite — replaces the temporary Task 6 content)

How the mini player works (the watch page is never left, so the `<video>` element and its playback survive):
1. **Dock** (swipe down on the player, or the ⌄ button): add class `ct-docked` to `<html>`. CSS pins `#player-container-id` to 160×90 bottom-left, shows a dock bar (title, play/pause, ✕) and a same-origin iframe `#ct-browse` with `src="/"` filling the rest of the screen.
2. The userscript also runs **inside** that iframe ("frame mode", `window.top !== window`): hooks + UI only, plus a capture click listener that turns taps on video links into `postMessage({ct:'play', href}, origin)` to the parent.
3. **Parent receives `play`**: removes the iframe, undocks, then navigates the main page SPA-style by clicking a hidden `<a href>` (YouTube's router picks it up). If the `v` param hasn't changed after 3 s, it falls back to `location.assign(href)`.
4. Tap the docked video or the title → undock. ✕ or a sideways swipe on the bar → pause + undock.

- [ ] **Step 1: Write the failing test `test/frame.test.js`**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { watchHrefFrom, startFrameMode } from '../src/frame.js';

const O = 'https://m.youtube.com';

test('watchHrefFrom: keeps v and t, drops tracking params', () => {
  assert.equal(watchHrefFrom('/watch?v=abc123DEF45&t=30s&pp=xyz', O), '/watch?v=abc123DEF45&t=30s');
  assert.equal(watchHrefFrom('https://m.youtube.com/watch?v=abc123DEF45&list=PL1', O), '/watch?v=abc123DEF45');
});

test('watchHrefFrom: shorts become watch URLs', () => {
  assert.equal(watchHrefFrom('/shorts/abc123DEF45', O), '/watch?v=abc123DEF45');
});

test('watchHrefFrom: rejects non-video and foreign links', () => {
  for (const h of ['https://evil.example/watch?v=abc123DEF45', '/results?search_query=x', '/watch', '/watch?v=', '/@channel', null, undefined, 42]) {
    assert.equal(watchHrefFrom(h, O), null, String(h));
  }
});

function fakeWin() {
  const ls = [];
  const posted = [];
  return {
    ls, posted,
    location: { origin: O },
    parent: { postMessage: (msg, origin) => posted.push([msg, origin]) },
    addEventListener: (t, fn, capture) => ls.push({ t, fn, capture }),
  };
}
function clickOn(href) {
  const calls = { prevent: 0, stop: 0 };
  const a = { getAttribute: (n) => (n === 'href' ? href : null) };
  const e = {
    target: { closest: (sel) => (href != null && sel === 'a[href]' ? a : null) },
    preventDefault: () => calls.prevent++,
    stopImmediatePropagation: () => calls.stop++,
  };
  return { e, calls };
}

test('startFrameMode: one capture click listener', () => {
  const w = fakeWin();
  startFrameMode(w);
  assert.equal(w.ls.length, 1);
  assert.equal(w.ls[0].t, 'click');
  assert.equal(w.ls[0].capture, true);
});

test('startFrameMode: video tap posts play to parent and is cancelled', () => {
  const w = fakeWin();
  startFrameMode(w);
  const { e, calls } = clickOn('/watch?v=abc123DEF45&pp=1');
  w.ls[0].fn(e);
  assert.deepEqual(w.posted, [[{ ct: 'play', href: '/watch?v=abc123DEF45' }, O]]);
  assert.deepEqual(calls, { prevent: 1, stop: 1 });
});

test('startFrameMode: other clicks pass through untouched', () => {
  const w = fakeWin();
  startFrameMode(w);
  const { e, calls } = clickOn('/results?search_query=x');
  w.ls[0].fn(e);
  const plain = clickOn(null);
  w.ls[0].fn(plain.e);
  w.ls[0].fn({ target: {}, preventDefault() { throw new Error('no'); } });
  assert.deepEqual(w.posted, []);
  assert.deepEqual(calls, { prevent: 0, stop: 0 });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/frame.test.js`
Expected: FAIL — cannot find `src/frame.js`.

- [ ] **Step 3: Create `src/frame.js`**

```js
export function watchHrefFrom(href, origin) {
  if (!href || typeof href !== 'string') return null;
  let u;
  try { u = new URL(href, origin); } catch { return null; }
  if (u.origin !== origin) return null;
  let id = null;
  if (u.pathname === '/watch') id = u.searchParams.get('v');
  else {
    const m = u.pathname.match(/^\/shorts\/([\w-]{6,})/);
    if (m) id = m[1];
  }
  if (!id || !/^[\w-]{6,}$/.test(id)) return null;
  const out = new URLSearchParams({ v: id });
  const t = u.pathname === '/watch' && u.searchParams.get('t');
  if (t) out.set('t', t);
  return `/watch?${out}`;
}

export function startFrameMode(win) {
  const origin = win.location.origin;
  win.addEventListener('click', (e) => {
    const a = e.target && typeof e.target.closest === 'function' ? e.target.closest('a[href]') : null;
    if (!a) return;
    const href = watchHrefFrom(a.getAttribute('href'), origin);
    if (!href) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    win.parent.postMessage({ ct: 'play', href }, origin);
  }, true);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/frame.test.js`
Expected: PASS.

- [ ] **Step 5: Create `src/miniplayer.js`**

No unit test (DOM-only); verified by e2e check (f) in Task 14. `cursor:pointer` on tappable non-button elements is required — iOS Safari does not fire `click` on plain divs without it.

```js
import { el, addStyle, findVideo, player, currentVideoId } from './util.js';
import { watchHrefFrom } from './frame.js';
import { attachSwipe } from './gesture.js';

const BAR_H = '90px';
const INSET = 'env(safe-area-inset-bottom, 0px)';

export const DOCK_CSS = `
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
  border: 0; z-index: 9998; background: #fff;
}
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
#ct-dockbar button {
  width: 44px; height: 44px; border: 0; background: transparent; color: #fff; font-size: 20px;
  cursor: pointer; -webkit-tap-highlight-color: transparent;
}
`;

let inited = false;

export function isDocked() {
  return document.documentElement.classList.contains('ct-docked');
}

function relayout() {
  try { window.dispatchEvent(new Event('resize')); } catch (e) { /* ignore */ }
}

function titleText() {
  const p = player();
  const d = p && p.getVideoData ? p.getVideoData() : null;
  return (d && d.title) || document.title.replace(/ - YouTube$/, '');
}

function syncBar() {
  const bar = document.getElementById('ct-dockbar');
  if (!bar) return;
  const v = findVideo();
  bar.querySelector('#ct-dock-play').textContent = v && !v.paused ? '❚❚' : '▶';
  bar.querySelector('#ct-dock-title').textContent = titleText();
}

function togglePlay() {
  const v = findVideo();
  if (!v) return;
  if (v.paused) v.play().catch(() => {});
  else v.pause();
}

function buildBar() {
  const bar = el('div', { id: 'ct-dockbar' });
  const title = el('div', { id: 'ct-dock-title' });
  const play = el('button', { id: 'ct-dock-play', type: 'button', 'aria-label': 'Play/pause' });
  const close = el('button', { id: 'ct-dock-close', type: 'button', 'aria-label': 'Close mini player' }, '✕');
  title.addEventListener('click', () => undock());
  play.addEventListener('click', (e) => { e.stopPropagation(); togglePlay(); syncBar(); });
  close.addEventListener('click', (e) => { e.stopPropagation(); closeMini(); });
  bar.append(title, play, close);
  attachSwipe(bar, { onSide: closeMini });
  return bar;
}

function ensureTapLayer(host) {
  if (host.querySelector('#ct-dock-tap')) return;
  const tap = el('div', { id: 'ct-dock-tap' });
  tap.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); undock(); });
  host.appendChild(tap);
}

export function dock() {
  if (isDocked()) return;
  const host = document.getElementById('player-container-id');
  if (!host || !currentVideoId() || !findVideo()) return;
  ensureTapLayer(host);
  document.body.appendChild(buildBar());
  document.body.appendChild(el('iframe', { id: 'ct-browse', src: '/', title: 'Browse' }));
  document.documentElement.classList.add('ct-docked');
  syncBar();
  relayout();
}

export function undock() {
  const frame = document.getElementById('ct-browse');
  if (frame) frame.remove();
  const bar = document.getElementById('ct-dockbar');
  if (bar) bar.remove();
  document.documentElement.classList.remove('ct-docked');
  relayout();
}

export function closeMini() {
  const v = findVideo();
  if (v) v.pause();
  undock();
}

function openWatch(href) {
  const want = new URL(href, location.origin).searchParams.get('v');
  const a = el('a', { href, style: 'display:none' });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => { if (currentVideoId() !== want) location.assign(href); }, 3000);
}

export function initMiniPlayer() {
  if (inited) return;
  inited = true;
  addStyle(DOCK_CSS, 'ct-dock');
  window.addEventListener('message', (e) => {
    const frame = document.getElementById('ct-browse');
    if (!frame || e.source !== frame.contentWindow) return;
    if (e.origin !== location.origin || !e.data || e.data.ct !== 'play') return;
    const href = watchHrefFrom(e.data.href, location.origin);
    if (!href) return;
    undock();
    openWatch(href);
  });
  document.addEventListener('play', syncBar, true);
  document.addEventListener('pause', syncBar, true);
}
```

- [ ] **Step 6: Verify it bundles**

Run: `npx esbuild src/miniplayer.js --bundle --format=iife > /dev/null && echo OK`
Expected: `OK`

- [ ] **Step 7: Rewrite `src/main.js`**

Order matters: `installHooks` runs synchronously at `document-start`, before YouTube's own scripts parse the first player response. Every other module is wrapped in `safe()` so one broken module never takes down the rest. `?cleantube=off` disables everything for that page load (kill switch for debugging).

```js
import { loadConfig } from './config.js';
import { safe, onReady, findVideo, player, currentVideoId, waitFor } from './util.js';
import { installHooks } from './hooks.js';
import { installVisibilityOverride, setupMediaSession } from './background.js';
import { startAdSkip } from './adskip.js';
import { enablePip, installButtons } from './pip.js';
import { maxQuality } from './quality.js';
import { attachSponsorBlock } from './sponsorblock.js';
import { installUi } from './ui.js';
import { attachSwipe } from './gesture.js';
import { startFrameMode } from './frame.js';
import { initMiniPlayer, dock, undock, closeMini, isDocked } from './miniplayer.js';

function inFrame() {
  try { return window.top !== window; } catch { return true; }
}

function watchNavigation(fn) {
  let last = null;
  const check = () => {
    if (location.href === last) return;
    last = location.href;
    const r = safe('nav', fn);
    if (r && typeof r.catch === 'function') r.catch((e) => console.warn('[clean-tube] nav', e));
  };
  for (const t of ['yt-navigate-finish', 'state-navigateend']) {
    document.addEventListener(t, check);
    window.addEventListener(t, check);
  }
  window.addEventListener('popstate', check);
  setInterval(check, 1000);
  onReady(check);
}

async function onWatchPage(config) {
  const id = currentVideoId();
  if (!id) {
    if (isDocked()) undock();
    return;
  }
  const video = await waitFor(findVideo, 15000, 250);
  if (!video || currentVideoId() !== id) return;

  safe('pip', () => enablePip(video, config.autoPip));
  safe('buttons', () => installButtons({ getVideo: findVideo, onDock: dock, showDock: config.miniPlayer }));
  if (config.miniPlayer) {
    safe('swipe', () => attachSwipe(document.getElementById('player-container-id'), {
      onDown: () => { if (!isDocked()) dock(); },
      onSide: () => { if (isDocked()) closeMini(); },
    }));
  }
  if (config.sponsorBlock) {
    safe('sponsorblock', () => attachSponsorBlock(video, id).catch(() => {}));
  }
  if (config.maxQuality) {
    safe('quality', () => { const r = maxQuality(id); if (r && r.catch) r.catch(() => {}); });
  }

  const ready = await waitFor(() => {
    const p = player();
    const d = p && p.getVideoData ? p.getVideoData() : null;
    return d && d.video_id === id;
  }, 10000, 250);
  if (ready && currentVideoId() === id) safe('mediasession', () => setupMediaSession(video, id));
}

function run() {
  if (location.hostname !== 'm.youtube.com') return;
  if (new URLSearchParams(location.search).get('cleantube') === 'off') return;

  // CT_CONFIG is a global var from the config block the build prepends.
  const config = loadConfig(typeof CT_CONFIG !== 'undefined' ? CT_CONFIG : undefined);

  safe('hooks', () => installHooks(window));
  onReady(() => safe('ui', () => installUi(config)));

  if (inFrame()) {
    safe('frame', () => startFrameMode(window));
    return;
  }

  safe('visibility', () => installVisibilityOverride(window));
  safe('adskip', () => startAdSkip());
  if (config.miniPlayer) onReady(() => safe('miniplayer', () => initMiniPlayer()));
  watchNavigation(() => onWatchPage(config));
}

run();
```

- [ ] **Step 8: Run tests, build, check for HTML-injection APIs**

Run: `npm test && npm run build`
Expected: all suites PASS; `built clean-tube 1.0.0`.

Run: `grep -cE 'innerHTML|outerHTML|insertAdjacentHTML' dist/clean-tube.user.js || true`
Expected: `0`

- [ ] **Step 9: Commit**

```bash
git add src/frame.js test/frame.test.js src/miniplayer.js src/main.js
git commit -m "feat: swipe-down mini player with in-page browse frame; wire all modules"
```

---

### Task 14: End-to-end checks (Playwright)

**Files:**
- Create: `e2e/e2e.py`

Runs the built `dist/clean-tube.user.js` against live m.youtube.com in **system Chrome** with the iPhone 15 profile (`channel="chrome"`: the corporate TLS proxy blocks Playwright's bundled browser downloads, so WebKit is not available; Chrome's iPhone emulation is the closest we get — the real-device test in Task 15 covers Safari specifics). Playwright for Python is already installed (`py -m playwright --version`). The script is injected into every frame with `add_init_script`, which mirrors the Userscripts extension at `document-start`, including inside the `#ct-browse` iframe.

Checks map to the spec:
- **control** — same page with `&cleantube=off`: prints whether YouTube served ad keys (INFO only; tells you whether check (a) was meaningful today) and confirms the kill switch works.
- **(a)** no ad keys in `ytInitialPlayerResponse` or `movie_player.getPlayerResponse()`
- **(b)** playback advances within 10 s
- **(c)** forced "real" hidden + `visibilitychange`/`blur`/`pagehide` → page still reports visible, video still playing
- **(d)** `autopictureinpicture` set, `disablepictureinpicture` absent, `#ct-pip` inside the player
- **(e)** injected upsell elements are `display:none`
- **(f)** dock → 3 in-frame navigations → same `<video>` element, still docked, still playing → tap a video in the frame → undocked, frame gone, new video playing. SKIPPED if the mini player is disabled.

Exit code 1 if any check fails.

- [ ] **Step 1: Create `e2e/e2e.py`**

```python
import os
import re
import subprocess
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist" / "clean-tube.user.js"
VID = "aqz-KE-bpKQ"  # Big Buck Bunny (10 min, stable upload)
URL = f"https://m.youtube.com/watch?v={VID}"
HEADED = bool(os.environ.get("CT_HEADED"))
AD_KEYS = ["adPlacements", "adSlots", "playerAds", "adBreakHeartbeatParams"]

results = []


def record(name, ok, detail=""):
    results.append((name, ok))
    tag = "PASS" if ok is True else ("SKIP" if ok is None else "FAIL")
    print(f"[{tag}] {name} {detail}".rstrip())


KICK = """() => {
  const v = document.querySelector('video');
  if (v) { v.muted = true; v.play().catch(() => {}); }
  const p = document.getElementById('movie_player');
  if (p && p.playVideo) p.playVideo();
}"""

CUR_TIME = "() => { const v = document.querySelector('video'); return v ? v.currentTime : -1; }"

AD_KEYS_FOUND = """() => {
  const keys = $KEYS;
  const found = new Set();
  const scan = (o) => { if (o && typeof o === 'object') for (const k of keys) if (k in o) found.add(k); };
  scan(window.ytInitialPlayerResponse);
  const p = document.getElementById('movie_player');
  try { scan(p && p.getPlayerResponse && p.getPlayerResponse()); } catch (e) {}
  return [...found];
}""".replace("$KEYS", str(AD_KEYS))


def safe_eval(target, expr, default=None):
    try:
        return target.evaluate(expr)
    except Exception:
        return default


def wait_true(target, expr, timeout=10.0, interval=0.25):
    end = time.time() + timeout
    while time.time() < end:
        if safe_eval(target, expr):
            return True
        time.sleep(interval)
    return False


def advancing(page, secs=2.0):
    t0 = safe_eval(page, CUR_TIME, -1)
    time.sleep(secs)
    t1 = safe_eval(page, CUR_TIME, -1)
    return t0 >= 0 and t1 > t0


def handle_consent(page):
    if "consent." in page.url:
        btn = page.get_by_role("button", name=re.compile("Reject all", re.I))
        if btn.count():
            btn.first.click()
            page.wait_for_load_state("domcontentloaded")


def open_watch(page, url):
    page.goto(url, wait_until="domcontentloaded")
    handle_consent(page)
    page.wait_for_selector("video", state="attached", timeout=20000)
    safe_eval(page, KICK)


def main():
    subprocess.run("npm run build", shell=True, cwd=ROOT, check=True)
    with sync_playwright() as p:
        browser = p.chromium.launch(
            channel="chrome",
            headless=not HEADED,
            args=["--autoplay-policy=no-user-gesture-required"],
        )
        dev = dict(p.devices["iPhone 15"])
        dev.pop("default_browser_type", None)
        ctx = browser.new_context(**dev, locale="en-US")
        ctx.add_cookies([{"name": "SOCS", "value": "CAI", "domain": ".youtube.com", "path": "/"}])

        # control: kill switch, no injection effect
        ctx_page = ctx.new_page()
        open_watch(ctx_page, URL + "&cleantube=off")
        time.sleep(3)
        served = safe_eval(ctx_page, AD_KEYS_FOUND, [])
        print(f"[INFO] control run ad keys served by YouTube: {served or 'none'}")
        record("control: kill switch leaves page untouched",
               safe_eval(ctx_page, "() => !document.getElementById('ct-buttons')", False))
        ctx_page.close()

        ctx.add_init_script(path=str(DIST))
        page = ctx.new_page()
        open_watch(page, URL)

        ok_b = wait_true(page, "() => { const v = document.querySelector('video'); return v && v.currentTime > 0.5; }", 10)
        record("(b) playback starts within 10 s", ok_b)

        keys = safe_eval(page, AD_KEYS_FOUND, ["<eval failed>"])
        record("(a) no ad keys in player response", keys == [], f"found={keys}" if keys else "")

        safe_eval(page, """() => {
          Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => true });
          Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => 'hidden' });
          for (const t of ['visibilitychange', 'pagehide']) document.dispatchEvent(new Event(t));
          window.dispatchEvent(new Event('blur'));
          window.dispatchEvent(new Event('pagehide'));
        }""")
        time.sleep(1)
        still = safe_eval(page, "() => document.hidden === false && !document.querySelector('video').paused", False)
        record("(c) survives hidden/visibilitychange", bool(still) and advancing(page))

        pip = safe_eval(page, """() => {
          const v = document.querySelector('video');
          const b = document.getElementById('ct-pip');
          const host = document.getElementById('player-container-id');
          if (!v || !b || !host) return 'missing ' + [!v && 'video', !b && '#ct-pip', !host && 'host'].filter(Boolean).join(',');
          if (!v.hasAttribute('autopictureinpicture')) return 'no autopictureinpicture';
          if (v.hasAttribute('disablepictureinpicture')) return 'disablepictureinpicture still set';
          const r = b.getBoundingClientRect(), h = host.getBoundingClientRect();
          return r.left >= h.left && r.right <= h.right && r.top >= h.top && r.bottom <= h.bottom ? 'ok' : 'button outside player';
        }""", "eval failed")
        record("(d) PiP enabled + button in player", pip == "ok", "" if pip == "ok" else pip)

        hidden = safe_eval(page, """() => ['ytm-mealbar-promo-renderer', 'ytm-statement-banner-renderer'].every((t) => {
          const n = document.createElement(t);
          document.body.appendChild(n);
          const d = getComputedStyle(n).display;
          n.remove();
          return d === 'none';
        })""", False)
        record("(e) upsells hidden", bool(hidden))

        run_dock_checks(page)

        browser.close()

    failed = [n for n, ok in results if ok is False]
    print(f"\n{len(failed)} failed: {failed}" if failed else "\nALL PASSED")
    sys.exit(1 if failed else 0)


DOCKED = "() => document.documentElement.classList.contains('ct-docked')"
SAME_VIDEO = "() => { const v = document.querySelector('#player-container-id video'); return !!v && v.__ctMark === 42; }"


def run_dock_checks(page):
    if not safe_eval(page, "() => !!document.getElementById('ct-dock-btn')", False):
        record("(f) mini player", None, "(disabled in config)")
        return
    safe_eval(page, "() => { document.querySelector('#player-container-id video').__ctMark = 42; }")
    safe_eval(page, """() => {
      const host = document.getElementById('player-container-id');
      const mk = (y) => new Touch({ identifier: 1, target: host, clientX: 150, clientY: y });
      host.dispatchEvent(new TouchEvent('touchstart', { touches: [mk(100)], changedTouches: [mk(100)], bubbles: true }));
      host.dispatchEvent(new TouchEvent('touchmove', { touches: [mk(180)], changedTouches: [mk(180)], bubbles: true }));
      host.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [mk(260)], bubbles: true }));
    }""")
    swiped = wait_true(page, DOCKED, 2)
    if not swiped:
        page.click("#ct-dock-btn")
    docked = wait_true(page, DOCKED, 3) and wait_true(page, "() => !!document.getElementById('ct-browse')", 3)
    record("(f1) docks" + ("" if swiped else " (via button; swipe did not)"), docked)
    if not docked:
        return

    frame = page.query_selector("#ct-browse").content_frame()
    for q in ["music", "news", "cooking"]:
        frame.goto(f"https://m.youtube.com/results?search_query={q}", wait_until="domcontentloaded")
        time.sleep(2)
        ok = safe_eval(page, SAME_VIDEO, False) and safe_eval(page, DOCKED, False) and advancing(page)
        record(f"(f2) plays on during in-frame navigation '{q}'", bool(ok))

    link = frame.locator('a[href^="/watch"]:visible').first
    link.wait_for(timeout=10000)
    link.click()
    navigated = wait_true(page, f"""() => !document.documentElement.classList.contains('ct-docked')
        && !document.getElementById('ct-browse')
        && new URLSearchParams(location.search).get('v') !== '{VID}'""", 10)
    safe_eval(page, KICK)
    record("(f3) tap in frame opens video full-size", navigated and wait_true(
        page, "() => { const v = document.querySelector('video'); return v && v.currentTime > 0.5; }", 10))


if __name__ == "__main__":
    main()
```

- [ ] **Step 2: Run it**

Run: `py e2e/e2e.py`
Expected: `ALL PASSED` (the `(f1)` line may say "via button" — synthetic touches are best-effort in Chrome; the swipe itself is covered by the unit tests and the real-device test). For a visible browser: `CT_HEADED=1 py e2e/e2e.py`.

Check the `[INFO] control run ad keys` line: if it says `none`, YouTube served no ads in this session and check (a) proved nothing (the spec wants a monetized video). Change `VID` to a popular music video, rerun until the control line lists ad keys, and keep that `VID`.

If a check fails, use superpowers:systematic-debugging: rerun headed, read the console (`[clean-tube]` warnings come from `safe()`), fix the module, rerun. Do not weaken a check to make it pass.

- [ ] **Step 3: Mini-player gate (only if (f2) or (f3) still fails after one debugging round)**

The spec requires playback to survive 3 in-frame navigations; if it can't, ship with the mini player off and PiP as the fallback. Change `miniPlayer: true` → `miniPlayer: false` in both `src/config.js` (`DEFAULTS`) and `scripts/header.mjs` (`CONFIG_BLOCK`), then:

Run: `npm test && py e2e/e2e.py`
Expected: all PASS, `(f) mini player` reported as SKIP.

```bash
git add src/config.js scripts/header.mjs dist/
git commit -m "chore: ship mini player disabled (PiP fallback)"
```

- [ ] **Step 4: Commit**

```bash
git add e2e/e2e.py dist/
git commit -m "test: Playwright e2e checks (a)-(f)"
```

---

### Task 15: README, release, real-device test (CHECKPOINT — needs user)

**Files:**
- Create: `README.md`
- Modify: `package.json` (version, only if anything changed since 1.0.0 was installed in Task 2's smoke test)

- [ ] **Step 1: Create `README.md`**

````markdown
# Clean Tube

Ad-free, app-like YouTube in iPhone Safari. One userscript for m.youtube.com:

- ads removed before the player sees them (plus a fast-skip fallback)
- keeps playing with the screen locked or Safari in the background, with lock-screen controls
- Picture in Picture (automatic when you leave Safari, or the **PiP** button)
- swipe the video down for a mini player and keep browsing
- SponsorBlock skips sponsor segments
- highest available quality

## Install (iPhone, ~3 minutes)

1. Install **Userscripts** (free, by Justin Wasack) from the App Store.
2. **Settings → Apps → Safari → Extensions → Userscripts**: turn it **On**, set **m.youtube.com** to **Allow**.
3. In Safari open
   `https://raw.githubusercontent.com/csavvas1/clean-tube/main/dist/clean-tube.user.js`
   → tap the **Userscripts** icon in the address bar → **Install**.
4. **Settings → General → Picture in Picture → Start PiP Automatically**: On.
5. Optional app icon: open m.youtube.com → Share → **Add to Home Screen**, with **Open as Web App OFF** (extensions don't run in web-app mode).

## Using it

| Do this | Get this |
|---|---|
| Lock the phone / switch app while a video plays | Audio keeps going; control it from the lock screen |
| Tap **PiP** (top-right of the video) or leave Safari | Floating video |
| Swipe the video **down**, or tap **⌄** | Mini player at the bottom; browse above it |
| Tap the mini video or its title | Back to full size |
| Tap a video while browsing in mini mode | It opens full size |
| Tap **✕** or swipe the mini bar sideways | Stop and close the mini player |

## Settings

Open the Userscripts app → **Clean Tube** → edit the block at the top:

```js
var CT_CONFIG = {
  hideShorts: false,   // true = hide Shorts shelves and tab
  sponsorBlock: true,  // skip sponsor / self-promo / "subscribe" segments
  maxQuality: true,    // pick the highest quality
  autoPip: true,       // PiP when you leave Safari
  miniPlayer: true     // swipe-down mini player
};
```

Automatic updates overwrite these edits — re-apply them after an update, or turn off updates for this script in the Userscripts app.

## Updates

The Userscripts app checks `clean-tube.meta.js` and only updates when `@version` increases. Every change to this repo bumps `version` in `package.json` and rebuilds `dist/`.

## Kill switch

Add `&cleantube=off` (or `?cleantube=off`) to any m.youtube.com URL to load that page without Clean Tube. Useful to tell whether a problem is YouTube's or ours.

## Troubleshooting

| Problem | Fix |
|---|---|
| Nothing changes, ads still show | Userscripts must be **Allowed** for m.youtube.com (step 2); make sure you're on **m.**youtube.com, not the YouTube app. |
| Stops when locked | Start playback first, then lock. If iOS still pauses it, press play on the lock screen once. |
| No PiP button | Reload the page. Check `autoPip` / PiP in iOS settings (step 4). |
| Mini player missing | `miniPlayer` may be `false` (it ships disabled if it couldn't pass testing). Use PiP instead. |
| Something broke after a YouTube change | Use the kill switch to confirm, then open an issue on the repo. |

## Development

```bash
npm install
npm test            # unit tests (node:test)
npm run build       # dist/clean-tube.user.js + dist/clean-tube.meta.js
py e2e/e2e.py       # Playwright checks against live m.youtube.com (CT_HEADED=1 to watch)
```

Release: bump `version` in `package.json`, `npm test && npm run build && py e2e/e2e.py`, commit `dist/`, push.
````

- [ ] **Step 2: Bump version if needed, full check**

If anything in `src/` changed after the user installed 1.0.0 during Task 2, set `"version": "1.0.1"` in `package.json` (otherwise the phone won't pick up the update).

Run: `npm test && npm run build && py e2e/e2e.py`
Expected: all unit suites PASS; `built clean-tube <version>`; `ALL PASSED` (or `(f)` SKIP if the Task 14 gate disabled the mini player).

- [ ] **Step 3: Commit and push**

```bash
git add README.md package.json dist/
git commit -m "docs: iPhone install and usage guide"
git push
```

Expected: push succeeds; `https://raw.githubusercontent.com/csavvas1/clean-tube/main/dist/clean-tube.user.js` shows the new `@version` (raw CDN can lag ~5 min).

- [ ] **Step 4: Real-device test (user, on iPhone)**

Ask the user to install/update via README steps 1–4, then play ~5 different videos (include one music video and one with a known sponsor segment) and report each item:

| # | Check | Pass when |
|---|---|---|
| 0 | First-tap playback | One tap on a video starts it (no second tap, no reload) |
| 1 | Pre-roll / mid-roll ads | None shown on any of the 5 videos |
| 2 | Lock screen | Audio continues ≥ 1 min locked; lock-screen play/pause + title + thumbnail work |
| 3 | Background | Switch to another app → PiP starts automatically; return → video still playing |
| 4 | PiP button | Opens and closes PiP |
| 5 | Mini player | Swipe down docks; browse 3 pages; video keeps playing; tap a video → opens full size; ✕ closes |
| 6 | SponsorBlock | Sponsor segment skipped |
| 7 | Quality | Settings shows highest available resolution |
| 8 | Kill switch | `&cleantube=off` shows normal YouTube |

Any failure: reproduce with the kill switch on/off, fix with superpowers:systematic-debugging, bump version, rebuild, push, re-test that item.
