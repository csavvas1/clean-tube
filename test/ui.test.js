import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UI_CSS, SHORTS_CSS, buildCss, isAppBanner, lockViewport, scrollStep, headerPinned } from '../src/ui.js';

const run = (ys, s) => (s ? ys : ys.slice(1))
  .reduce((acc, y) => scrollStep(acc, y), s || { hidden: false, anchor: ys[0], last: ys[0] });

test('scrollStep hides the header after scrolling down past the threshold', () => {
  assert.equal(run([100, 110]).hidden, false);
  assert.equal(run([100, 200]).hidden, true);
});

test('scrollStep ignores small jitter', () => {
  assert.equal(run([300, 310, 300, 312]).hidden, false);
  assert.equal(run([300, 400, 390, 400, 385]).hidden, true);
});

test('scrollStep shows the header again after scrolling up past the threshold', () => {
  assert.equal(run([300, 600, 560]).hidden, false);
  assert.equal(run([300, 600, 590]).hidden, true);
});

test('scrollStep re-anchors on direction change', () => {
  const s = run([300, 600, 590]);
  assert.equal(s.anchor, 600);
  assert.equal(run([580, 600, 620], s).hidden, true);
});

test('scrollStep always shows the header near the top', () => {
  assert.equal(run([400, 800, 40]).hidden, false);
  assert.equal(run([0, 50]).hidden, false);
});

test('headerPinned keeps the header on watch and shorts pages only', () => {
  assert.equal(headerPinned('/watch'), true);
  assert.equal(headerPinned('/shorts/abc'), true);
  assert.equal(headerPinned('/results'), false);
  assert.equal(headerPinned('/'), false);
  assert.equal(headerPinned('/@chan'), false);
});

test('UI_CSS slides the header away when ct-hdr-hide is set', () => {
  assert.match(UI_CSS, /html\.ct-hdr-hide #header-bar\s*\{[^}]*transform:\s*translateY\(-100%\)/);
  assert.match(UI_CSS, /#header-bar\s*\{[^}]*transition:\s*transform/);
});

test('UI_CSS hides upsells and ad containers', () => {
  for (const sel of ['ytm-mealbar-promo-renderer', 'ytm-statement-banner-renderer', 'ytm-promoted-sparkles-web-renderer', 'ytm-companion-ad-renderer', '.ytp-ad-module']) {
    assert.ok(UI_CSS.includes(sel), sel);
  }
  assert.match(UI_CSS, /display:\s*none\s*!important/);
});

test('UI_CSS adds no overlay buttons to the player', () => {
  for (const id of ['#ct-buttons', '#ct-pip', '#ct-dock-btn']) assert.ok(!UI_CSS.includes(id), id);
});

test('UI_CSS stops browser pan/pull-to-refresh on the player and pinch/double-tap zoom', () => {
  assert.match(UI_CSS, /#player-container-id\s*\{[^}]*touch-action:\s*none/);
  assert.match(UI_CSS, /html\s*\{[^}]*touch-action:\s*pan-x pan-y/);
});

test('UI_CSS removes browser feel: bounce, callouts, selection, tap flash', () => {
  assert.match(UI_CSS, /overscroll-behavior:\s*none/);
  assert.match(UI_CSS, /-webkit-touch-callout:\s*none/);
  assert.match(UI_CSS, /-webkit-user-select:\s*none/);
  assert.match(UI_CSS, /-webkit-tap-highlight-color:\s*transparent/);
  assert.match(UI_CSS, /input,\s*textarea[^{]*\{[^}]*-webkit-user-select:\s*text/);
});

test('UI_CSS hides "Open App" links and app-promo bottom sheets', () => {
  assert.ok(UI_CSS.includes('a[href^="vnd.youtube"]'));
  assert.ok(UI_CSS.includes('ytm-bottom-sheet-renderer:has(a[href^="vnd.youtube"])'));
});

test('isAppBanner matches only the Safari smart app banner meta', () => {
  const meta = (name) => ({ nodeName: 'META', getAttribute: (k) => (k === 'name' ? name : null) });
  assert.equal(isAppBanner(meta('apple-itunes-app')), true);
  assert.equal(isAppBanner(meta('Apple-Itunes-App')), true);
  assert.equal(isAppBanner(meta('viewport')), false);
  assert.equal(isAppBanner({ nodeName: 'DIV', getAttribute: () => 'apple-itunes-app' }), false);
  assert.equal(isAppBanner(null), false);
});

test('lockViewport caps zoom without dropping existing viewport settings', () => {
  assert.equal(lockViewport('width=device-width,initial-scale=1'), 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no');
  assert.equal(lockViewport('width=device-width, maximum-scale=5, user-scalable=yes'), 'width=device-width, maximum-scale=1, user-scalable=no');
  assert.equal(lockViewport(''), 'maximum-scale=1, user-scalable=no');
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
