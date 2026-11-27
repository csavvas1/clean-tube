import { dbg } from './debug.js';

const MIN = 80;
const RATIO = 1.5;
const MAX_MS = 800;
const SLOP = 8;
const COMPLETE_P = 0.3;
const FLICK_V = 0.4;
const STALE_MS = 100;

export function classifySwipe(dx, dy, ms) {
  if (ms > MAX_MS) return null;
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (dy >= MIN && ay > RATIO * ax) return 'down';
  if (-dy >= MIN && ay > RATIO * ax) return 'up';
  if (ax >= MIN && ax > RATIO * ay) return 'side';
  return null;
}

// p = fraction of the way travelled, v = finger speed in the drag direction (px/ms).
export function shouldComplete(p, v) {
  if (v <= -FLICK_V) return false;
  return p >= COMPLETE_P || (p > 0.05 && v >= FLICK_V);
}

// Finish at the finger's speed so a flick doesn't slow down on release.
export function settleMs(remainingPx, v, max = 260) {
  const ms = Math.abs(remainingPx) / Math.max(Math.abs(v || 0), 0.8);
  return Math.round(Math.min(max, Math.max(140, ms)));
}

const round = (n) => Math.round(n * 1000) / 1000;

// Transform for an element laid out at `at` (transform-origin top left) to appear p of the way to `to`.
export function rectTransform(at, to, p) {
  const x = round((to.left - at.left) * p);
  const y = round((to.top - at.top) * p);
  const s = round(1 + (to.width / at.width - 1) * p);
  return `translate3d(${x}px, ${y}px, 0) scale(${s})`;
}

// Vertical offset that keeps the bottom dock bar level with the player's current position.
export function barShift(mode, from, to, p) {
  const mini = mode === 'dock' ? to : from;
  return round(from.top + (to.top - from.top) * p - mini.top) || 0;
}

// object-fit: contain, centred: where media of the given intrinsic size sits inside box.
export function fitRect(box, media) {
  if (!media.width || !media.height) return { left: 0, top: 0, width: box.width, height: box.height };
  const s = Math.min(box.width / media.width, box.height / media.height);
  const width = round(media.width * s);
  const height = round(media.height * s);
  return { left: round((box.width - width) / 2), top: round((box.height - height) / 2), width, height };
}

export function needsRefit(actualWidth, expectedWidth) {
  return expectedWidth > 0 && actualWidth < 0.9 * expectedWidth;
}

const handlers = new WeakMap();

// drag: { dir() -> 'down'|'up'|null, start(dir) -> false to refuse, move(d), end(d, v) }; d is px in dir, >= 0.
export function attachSwipe(target, { onDown, onUp, onSide, drag } = {}) {
  if (!target) return;
  const had = handlers.has(target);
  handlers.set(target, { onDown, onUp, onSide, drag });
  if (had) return;

  let start = null;
  let active = null;
  let last = null;
  let prev = null;

  const cancel = () => {
    const h = active;
    dbg('g-cancel', `active=${!!h}`);
    start = null;
    active = null;
    if (h) h.drag.end(0, 0);
  };

  target.addEventListener('touchstart', (e) => {
    active = null;
    start = e.touches && e.touches.length === 1
      ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now(), axis: null, moves: 0, blocked: 0 }
      : null;
    dbg('g-start', `n=${e.touches ? e.touches.length : 0}`);
    last = prev = start && { y: start.y, t: start.t };
  }, { passive: true, capture: true });

  // Non-passive so a drag on the player doesn't also scroll or pull-to-refresh the page.
  target.addEventListener('touchmove', (e) => {
    if (!start) return;
    if (!e.touches || e.touches.length !== 1) { cancel(); return; }
    const dx = e.touches[0].clientX - start.x;
    const dy = e.touches[0].clientY - start.y;
    prev = last;
    last = { y: e.touches[0].clientY, t: Date.now() };
    start.moves += 1;

    if (!start.axis && Math.max(Math.abs(dx), Math.abs(dy)) >= SLOP) {
      start.axis = Math.abs(dy) >= Math.abs(dx) ? 'y' : 'x';
      const h = handlers.get(target) || {};
      const dir = start.axis === 'y' && h.drag ? h.drag.dir() : null;
      const sign = dir === 'down' ? 1 : dir === 'up' ? -1 : 0;
      if (sign && sign * dy > 0 && h.drag.start(dir) !== false) active = { drag: h.drag, sign };
      dbg('g-axis', start.axis, `dir=${dir}`, `dx=${Math.round(dx)} dy=${Math.round(dy)}`, `drag=${!!active}`, `cancelable=${e.cancelable}`);
    }

    if (active) {
      if (e.cancelable) { e.preventDefault(); start.blocked += 1; }
      active.drag.move(Math.max(0, active.sign * dy));
      return;
    }
    // Safari commits to scrolling on the first move, so cancel from the first downward pixel.
    const up = dy < 0 && !!(handlers.get(target) || {}).onUp;
    if ((dy > 0 || up) && Math.abs(dy) >= Math.abs(dx) && e.cancelable) { e.preventDefault(); start.blocked += 1; }
  }, { passive: false, capture: true });

  target.addEventListener('touchcancel', cancel, { passive: true, capture: true });

  // A second finger landing outside the player never reaches the target's listeners.
  const doc = target.ownerDocument;
  if (doc) {
    doc.addEventListener('touchstart', (e) => {
      if (e.touches && e.touches.length > 1 && start) cancel();
    }, { passive: true, capture: true });
  }

  target.addEventListener('touchend', (e) => {
    const s = start;
    const a = active;
    start = null;
    active = null;
    const end = e.changedTouches && e.changedTouches[0];
    dbg('g-end', `drag=${!!a}`, s ? `moves=${s.moves} blocked=${s.blocked}` : 'no-start', end && s ? `dy=${Math.round(end.clientY - s.y)}` : '');
    if (!s || !end || (e.touches && e.touches.length > 0)) {
      if (a) a.drag.end(0, 0);
      return;
    }
    if (a) {
      const now = Date.now();
      const fresh = last && prev && now - last.t < STALE_MS;
      const v = fresh ? (a.sign * (last.y - prev.y)) / Math.max(1, last.t - prev.t) : 0;
      a.drag.end(Math.max(0, a.sign * (end.clientY - s.y)), v);
      return;
    }
    const kind = classifySwipe(end.clientX - s.x, end.clientY - s.y, Date.now() - s.t);
    const h = handlers.get(target) || {};
    if (kind === 'down' && h.onDown) h.onDown();
    else if (kind === 'up' && h.onUp) h.onUp();
    else if (kind === 'side' && h.onSide) h.onSide();
  }, { passive: true, capture: true });
}
