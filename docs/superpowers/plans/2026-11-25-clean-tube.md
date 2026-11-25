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
| `src/util.js` | `safe`, `onReady`, `el`, `addStyle`, `findVideo`, `currentVideoId`, `onVideo`, `player` |
| `src/prune.js` | pure `pruneAds(obj)`, `hasAdText(str)` |
| `src/hooks.js` | `installHooks(win)` — JSON.parse, Response.json, ytInitial* setter traps |
| `src/background.js` | `installVisibilityOverride(win)`, `setupMediaSession(id)` |
| `src/adskip.js` | `startAdSkip()` fallback for ads that slip through |
| `src/pip.js` | `enablePip(video)`, `togglePip(video)`, `installButtons(onDock)` |
| `src/quality.js` | `maxQuality()`, `applyMaxQuality()` with retries |
| `src/sponsorblock.js` | `segmentUrl`, `parseSegments`, `skipTarget` (pure) + `attachSponsorBlock(video, id)` |
| `src/ui.js` | `UI_CSS`, `SHORTS_CSS`, `installUi(config)` |
| `src/gesture.js` | pure `classifySwipe(dx, dy, ms)` + `attachSwipe(target, handlers)` |
| `src/miniplayer.js` | dock/undock, dock bar, browse iframe, message listener |
| `src/frame.js` | `startFrameMode()` — intercept `/watch` taps inside the browse iframe |
| `src/main.js` | entry: kill switch, frame detection, wires all modules |
| `test/*.test.js` | node:test units for header, prune, hooks, sponsorblock, gesture, config |
| `e2e/e2e.py` | Playwright checks (a)–(f) from the spec |
| `README.md` | iPhone install + settings guide |

DOM-heavy modules (background, adskip, pip, quality, ui, miniplayer, frame) have no unit tests (no jsdom dependency); they are verified by `e2e/e2e.py` in Task 14.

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

<!-- PLAN-CONTINUES: WIP 2026-11-25 — Tasks 11-15 still to be written in full (TDD steps + complete code), then self-review vs spec. Outline:
Task 11 ui.js: UI_CSS (hide ytm-mealbar-promo-renderer, ytm-statement-banner-renderer, ad containers, "open app" upsells; #ct-buttons styling top-right), SHORTS_CSS (ytm-reel-shelf-renderer, pivot Shorts tab, a[href^="/shorts"] items), installUi(config) via addStyle.
Task 12 gesture.js: pure classifySwipe(dx,dy,ms) -> 'down' if dy>=80 && |dy|>1.5|dx|; 'side' if |dx|>=80 && |dx|>1.5|dy|; else null (+ node:test). attachSwipe(target,{onDown,onSide}) via touchstart/touchend, passive.
Task 13 miniplayer.js + frame.js + main.js: dock = html.ct-docked class (CSS !important pins #player-container-id 160x90 bottom-left, z 9999), dock bar (title, play/pause, close; built with createElement), #ct-browse iframe src '/' covering top..calc(100%-90px). window message {ct:'play',href} -> remove iframe, undock, temp <a href> click (SPA nav). Tap dock video -> undock. Close -> pause+undock. Swipe side on bar -> close. frame.js: capture click on a[href*="/watch"] -> preventDefault + parent.postMessage({ct:'play',href}, location.origin); origin check in parent. main.js: ?cleantube=off kill switch; installHooks(window) first (sync, document-start); frame mode (window.top!==window) => hooks + ui + frame only; top => visibility override, adskip, ui, per-video (enablePip, installButtons, maxQuality, sponsorblock, mediaSession, swipe) on yt-navigate-finish/state-navigateend + 1s URL-poll fallback; each wrapped in safe().
Task 14 e2e/e2e.py: Python Playwright channel=chrome, iPhone 15, --autoplay-policy=no-user-gesture-required, add_init_script(dist file), consent "Reject all", muted playVideo; checks a) ytInitialPlayerResponse has no adPlacements b) currentTime advances <10s c) dispatch visibilitychange w/ forced hidden -> still playing d) autopictureinpicture attr e) upsell hidden f) dock -> 3 in-frame navigations -> playing, same video el. Run: py e2e/e2e.py.
Task 15 README (iPhone install: Userscripts app, Safari ext Allow, open raw .user.js -> Install, PiP Start Automatically, Home Screen w/ Open as Web App OFF), bump version, build, push, user real-device test (~5 videos). -->

