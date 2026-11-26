const KEY = 'ct-debug';
const MAX = 16;

let on = null;
let box = null;
const lines = [];

// ?ctdebug=1 turns the on-screen log on (remembered), ?ctdebug=0 turns it off.
export function parseDebugFlag(search, stored) {
  const q = new URLSearchParams(search).get('ctdebug');
  if (q === '1') return { on: true, store: 'set' };
  if (q === '0') return { on: false, store: 'clear' };
  return { on: stored === '1', store: null };
}

export function debugEnabled() {
  if (on !== null) return on;
  try {
    const r = parseDebugFlag(location.search, localStorage.getItem(KEY));
    if (r.store === 'set') localStorage.setItem(KEY, '1');
    else if (r.store === 'clear') localStorage.removeItem(KEY);
    on = r.on;
  } catch { on = false; }
  return on;
}

export function describe(n) {
  if (!n || !n.tagName) return String(n);
  const id = n.id ? `#${n.id}` : '';
  const cls = typeof n.className === 'string' && n.className ? `.${n.className.trim().split(/\s+/)[0]}` : '';
  return `${n.tagName.toLowerCase()}${id}${cls}`;
}

function render() {
  if (!box) {
    if (!document.body) return;
    box = document.createElement('div');
    box.id = 'ct-debug';
    box.style.cssText = 'position:fixed;left:0;right:0;bottom:100px;z-index:2147483647;pointer-events:none;'
      + 'background:rgba(0,0,0,.75);color:#0f0;font:10px/1.25 ui-monospace,Menlo,monospace;'
      + 'white-space:pre-wrap;padding:4px;max-height:40vh;overflow:hidden;';
    document.body.appendChild(box);
  }
  box.textContent = lines.join('\n');
}

export function dbg(...parts) {
  if (!debugEnabled()) return;
  const t = new Date();
  const ts = `${t.getSeconds().toString().padStart(2, '0')}.${t.getMilliseconds().toString().padStart(3, '0')}`;
  lines.push(`${ts} ${parts.join(' ')}`);
  if (lines.length > MAX) lines.shift();
  try { render(); } catch { /* ignore */ }
}

// Logs where every touch actually lands, independent of the player listeners.
export function installTouchProbe(doc) {
  if (!debugEnabled()) return;
  doc.addEventListener('touchstart', (e) => {
    const host = doc.getElementById('player-container-id');
    const t = e.target;
    dbg('doc-start', describe(t), host ? (host.contains(t) ? 'IN-player' : 'OUT-player') : 'NO-host', `n=${e.touches.length}`);
  }, { passive: true, capture: true });
  doc.addEventListener('touchcancel', () => dbg('doc-CANCEL'), { passive: true, capture: true });
}
