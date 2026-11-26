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

  // Non-passive so a downward drag on the player doesn't also scroll or pull-to-refresh the page.
  target.addEventListener('touchmove', (e) => {
    if (!start) return;
    if (!e.touches || e.touches.length !== 1) { start = null; return; }
    const dx = e.touches[0].clientX - start.x;
    const dy = e.touches[0].clientY - start.y;
    // Safari commits to scrolling on the first move, so cancel from the first downward pixel.
    if (dy > 0 && dy >= Math.abs(dx) && e.cancelable) e.preventDefault();
  }, { passive: false });

  // A second finger landing outside the player never reaches the target's listeners.
  const doc = target.ownerDocument;
  if (doc) {
    doc.addEventListener('touchstart', (e) => {
      if (e.touches && e.touches.length > 1) start = null;
    }, { passive: true, capture: true });
  }

  target.addEventListener('touchend', (e) => {
    const s = start;
    start = null;
    const end = e.changedTouches && e.changedTouches[0];
    if (!s || !end || (e.touches && e.touches.length > 0)) return;
    const kind = classifySwipe(end.clientX - s.x, end.clientY - s.y, Date.now() - s.t);
    const h = handlers.get(target) || {};
    if (kind === 'down' && h.onDown) h.onDown();
    else if (kind === 'side' && h.onSide) h.onSide();
  }, { passive: true });
}
