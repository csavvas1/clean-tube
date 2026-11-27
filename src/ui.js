import { addStyle } from './util.js';
import { rlog } from './remotelog.js';

const APP_LINK = 'a[href^="vnd.youtube"]';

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
  APP_LINK,
  `ytm-button-renderer:has(> ${APP_LINK})`,
  `ytm-bottom-sheet-renderer:has(${APP_LINK})`,
  `bottom-sheet-container:has(${APP_LINK})`,
];

export const UI_CSS = `
${HIDE.join(',\n')} { display: none !important; }
html { touch-action: pan-x pan-y; -webkit-text-size-adjust: 100%; }
html, body {
  overscroll-behavior: none; -webkit-tap-highlight-color: transparent;
  -webkit-touch-callout: none; -webkit-user-select: none; user-select: none;
}
input, textarea, [contenteditable] { -webkit-user-select: text; user-select: text; -webkit-touch-callout: default; }
#player-container-id { touch-action: none; }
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

export function isAppBanner(node) {
  return !!node && node.nodeName === 'META'
    && /^apple-itunes-app$/i.test(node.getAttribute('name') || '');
}

export function lockViewport(content) {
  const parts = String(content || '').split(',').map((s) => s.trim())
    .filter((s) => s && !/^(maximum-scale|user-scalable)\s*=/i.test(s));
  return [...parts, 'maximum-scale=1', 'user-scalable=no'].join(', ');
}

let bannerMetaAtStart = null;

// Compact, anonymous description of what sits at the top of the screen.
export function topElements(doc, win) {
  if (typeof doc.elementsFromPoint !== 'function') return null;
  const out = {};
  for (const y of [10, 40, 70]) {
    out[y] = doc.elementsFromPoint(win.innerWidth / 2, y).slice(0, 4).map((el) => {
      const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/)[0] : '';
      return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${cls ? `.${cls.slice(0, 30)}` : ''}`;
    });
  }
  return out;
}

// Runs at document-start: Safari reads the smart app banner meta during parsing.
export function blockAppPrompts(doc) {
  const strip = (root) => root.querySelectorAll('meta[name="apple-itunes-app" i]').forEach((m) => m.remove());
  bannerMetaAtStart = !!doc.querySelector('meta[name="apple-itunes-app" i]');
  strip(doc);
  const mo = new MutationObserver((recs) => {
    for (const r of recs) for (const n of r.addedNodes) if (isAppBanner(n)) n.remove();
  });
  mo.observe(doc.documentElement || doc, { childList: true, subtree: true });
  doc.addEventListener('DOMContentLoaded', () => {
    mo.disconnect();
    strip(doc);
    if (doc.head) mo.observe(doc.head, { childList: true });
  }, { once: true });
  doc.addEventListener('click', (e) => {
    const a = e.target && typeof e.target.closest === 'function' ? e.target.closest(APP_LINK) : null;
    if (a) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
}

export function installUi(config) {
  addStyle(buildCss(config), 'ct-ui');
  const vp = document.querySelector('meta[name="viewport"]');
  if (vp) vp.setAttribute('content', lockViewport(vp.getAttribute('content')));
  // iOS ignores user-scalable=no; cancelling Safari's gesture events is what blocks pinch-zoom.
  for (const t of ['gesturestart', 'gesturechange']) {
    document.addEventListener(t, (e) => e.preventDefault(), { passive: false });
  }
  setTimeout(() => {
    try { rlog('banner', { meta: bannerMetaAtStart, top: topElements(document, window) }); } catch { /* diagnostics only */ }
  }, 3000);
}
