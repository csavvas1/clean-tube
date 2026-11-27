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
               safe_eval(ctx_page, "() => !document.getElementById('ct-ui')", False))
        ctx_page.close()

        ctx.add_init_script(script=MS_CAPTURE)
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
          if (!v) return 'missing video';
          if (!v.hasAttribute('autopictureinpicture')) return 'no autopictureinpicture';
          if (v.hasAttribute('disablepictureinpicture')) return 'disablepictureinpicture still set';
          return document.querySelector('#player-container-id [id^="ct-"]:not(#ct-dock-tap)') ? 'overlay buttons present' : 'ok';
        }""", "eval failed")
        record("(d) auto-PiP enabled, no overlay buttons", pip == "ok", "" if pip == "ok" else pip)

        hidden = safe_eval(page, """() => ['ytm-mealbar-promo-renderer', 'ytm-statement-banner-renderer'].every((t) => {
          const n = document.createElement(t);
          document.body.appendChild(n);
          const d = getComputedStyle(n).display;
          n.remove();
          return d === 'none';
        })""", False)
        record("(e) upsells hidden", bool(hidden))

        safe_eval(page, """() => {
          const d = document.createElement('div');
          d.id = 'ct-test-dlg'; d.setAttribute('role', 'dialog');
          d.append('Video paused. Continue watching?');
          for (const t of ['No', 'Yes']) { const b = document.createElement('button'); b.textContent = t; d.append(b); }
          d.lastChild.onclick = () => { window.__ctYes = true; d.remove(); };
          document.body.append(d);
          document.querySelector('video').pause();
        }""")
        confirmed = wait_true(page, "() => window.__ctYes === true && !document.querySelector('video').paused", 4)
        safe_eval(page, "() => { const d = document.getElementById('ct-test-dlg'); if (d) d.remove(); }")
        record("(i1) 'Continue watching?' prompt is confirmed and playback resumes", confirmed)

        run_dock_checks(page)

        run_header_check(ctx)

        run_track_check(ctx)
        run_fullscreen_check(ctx)

        run_late_check(browser, dev)

        browser.close()

    failed = [n for n, ok in results if ok is False]
    print(f"\n{len(failed)} failed: {failed}" if failed else "\nALL PASSED")
    sys.exit(1 if failed else 0)


DOCKED = "() => document.documentElement.classList.contains('ct-docked')"
SAME_VIDEO = "() => { const v = document.querySelector('#player-container-id video'); return !!v && v.__ctMark === 42; }"


# Dispatched on whatever is topmost at the player centre, as a real finger would hit it.
DRAG = """(dy) => {
  const host = document.getElementById('player-container-id');
  const r = host.getBoundingClientRect();
  const x = r.left + r.width / 2, y0 = r.top + r.height / 2;
  const tgt = document.elementFromPoint(x, y0) || host;
  const mk = (y) => new Touch({ identifier: 1, target: tgt, clientX: x, clientY: y });
  const fire = (type, y, touching) => tgt.dispatchEvent(new TouchEvent(type, {
    touches: touching ? [mk(y)] : [], changedTouches: [mk(y)], bubbles: true, cancelable: true }));
  fire('touchstart', y0, true);
  fire('touchmove', y0 + dy / 2, true);
  return new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => {
    const t = host.style.transform;
    const bar = document.getElementById('ct-dockbar');
    window.__ctBarT = bar ? getComputedStyle(bar).transform : '';
    fire('touchend', y0 + dy, false);
    res(t);
  })));
}"""


def drag(page, dy):
    try:
        return page.evaluate(DRAG, dy)
    except Exception:
        return None


VIDEO_FILLS_PLAYER = """() => {
  const host = document.getElementById('player-container-id');
  const v = host && host.querySelector('video');
  const mp = document.getElementById('movie_player');
  const w = host ? host.offsetWidth : 0;
  return !!v && !!mp && w > 200 && mp.offsetWidth >= 0.9 * w && v.offsetWidth >= 0.9 * w;
}"""

# What the iPhone player leaves behind after a docked resize: inline mini sizes on the player chain.
STALE_MINI_SIZES = """() => {
  for (const sel of ['#movie_player', '.html5-video-container', '#player-container-id video']) {
    const n = document.querySelector(sel);
    if (n) { n.style.width = '160px'; n.style.height = '90px'; }
  }
}"""


# Smallest player/video width relative to the host, per frame, once the expand has landed.
SHRINK_WATCH = """() => {
  window.__ctShrink = null;
  const t0 = performance.now();
  const tick = () => {
    const h = document.documentElement.classList;
    const host = document.getElementById('player-container-id');
    if (!h.contains('ct-docked') && !h.contains('ct-dragging') && host) {
      const w = host.getBoundingClientRect().width;
      for (const s of ['#movie_player', 'video']) {
        const n = host.querySelector(s);
        if (!n || !w) continue;
        const r = Math.round((n.getBoundingClientRect().width / w) * 100) / 100;
        window.__ctShrink = window.__ctShrink === null ? r : Math.min(window.__ctShrink, r);
      }
    }
    if (performance.now() - t0 < 2500) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}"""


def tap_player(page):
    box = safe_eval(page, """() => { const b = document.getElementById('player-container-id').getBoundingClientRect();
        return [b.left + b.width / 2, b.top + b.height / 2]; }""")
    if box:
        page.touchscreen.tap(box[0], box[1])
        time.sleep(0.4)


def tap_el(page, sel):
    box = safe_eval(page, f"""() => {{ const n = document.querySelector('{sel}'); if (!n) return null;
        const b = n.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; }}""")
    if box:
        page.touchscreen.tap(box[0], box[1])
        time.sleep(0.3)


MINI_GEOMETRY = """() => {
  const f = document.getElementById('ct-browse');
  const nav = f && f.contentDocument && f.contentDocument.querySelector('ytm-pivot-bar-renderer');
  if (!nav) return null;
  const off = f.getBoundingClientRect().top;
  return { navTop: nav.getBoundingClientRect().top + off,
    host: document.getElementById('player-container-id').getBoundingClientRect().bottom,
    bar: document.getElementById('ct-dockbar').getBoundingClientRect().bottom };
}"""

MINI_ABOVE_NAV = f"""() => {{ const g = ({MINI_GEOMETRY})();
  return !!g && g.bar <= g.navTop + 1 && g.host <= g.navTop + 1; }}"""


def run_dock_checks(page):
    if not safe_eval(page, "() => !!document.getElementById('ct-dock')", False):
        record("(f) mini player", None, "(disabled in config)")
        return
    safe_eval(page, "() => { document.querySelector('#player-container-id video').__ctMark = 42; }")
    # Tapping first brings up YouTube's controls overlay, which stops touch propagation.
    tap_player(page)
    t_down = drag(page, 160)
    record("(f0) player follows finger during drag (after tap)", bool(re.search(r"translate3d\(0px, [1-9]", t_down or "")), t_down or "")
    docked = wait_true(page, DOCKED, 3) and wait_true(page, "() => !!document.getElementById('ct-browse')", 3)
    record("(f1) swipe down docks", docked)
    if not docked:
        return

    safe_eval(page, STALE_MINI_SIZES)
    safe_eval(page, SHRINK_WATCH)
    drag(page, -160)
    bar_t = safe_eval(page, "() => window.__ctBarT", "") or ""
    record("(f4a) dock bar moves up with the player while expanding", bool(re.search(r"matrix\(1, 0, 0, 1, 0, -[1-9]", bar_t)), bar_t)
    expanded = wait_true(page, "() => !document.documentElement.classList.contains('ct-docked')", 2)
    record("(f4) swipe up on mini player expands", expanded and safe_eval(page, SAME_VIDEO, False))
    if not expanded:
        return
    record("(f5) video fills the player after expanding", wait_true(page, VIDEO_FILLS_PLAYER, 2))
    time.sleep(1.5)
    worst = safe_eval(page, "() => window.__ctShrink", None)
    record("(f5b) player never shrinks back after expanding", worst is not None and worst >= 0.9, f"min ratio={worst}")
    time.sleep(0.5)
    drag(page, 160)
    if not wait_true(page, DOCKED, 3):
        record("(f4b) re-dock via swipe", False)
        return
    time.sleep(0.5)

    record("(f7) mini player sits above the bottom nav bar", wait_true(page, MINI_ABOVE_NAV, 3),
           str(safe_eval(page, MINI_GEOMETRY, "")))

    playing = wait_true(page, "() => document.getElementById('ct-dock-play').hasAttribute('data-playing')", 3)
    tap_el(page, "#ct-dock-play")
    paused = wait_true(page, """() => document.querySelector('#player-container-id video').paused
        && !document.getElementById('ct-dock-play').hasAttribute('data-playing')""", 3)
    tap_el(page, "#ct-dock-play")
    resumed = wait_true(page, """() => !document.querySelector('#player-container-id video').paused
        && document.getElementById('ct-dock-play').hasAttribute('data-playing')""", 3)
    record("(f8) dock play button toggles and shows the video state", playing and paused and resumed,
           f"playing={playing} paused={paused} resumed={resumed}")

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
        && getComputedStyle(document.getElementById('ct-browse')).visibility === 'hidden'
        && new URLSearchParams(location.search).get('v') !== '{VID}'""", 10)
    safe_eval(page, KICK)
    record("(f3) tap in frame opens video full-size", navigated and wait_true(
        page, "() => { const v = document.querySelector('video'); return v && v.currentTime > 0.5; }", 10))
    if not navigated:
        return

    time.sleep(1)
    tap_player(page)
    drag(page, 160)
    if not wait_true(page, DOCKED, 3):
        record("(f6) close mini player returns to browsing", False, "re-dock failed")
        return
    time.sleep(0.5)
    tap_el(page, "#ct-dock-close")
    closed = wait_true(page, """() => {
        const h = document.documentElement.classList;
        const f = document.getElementById('ct-browse');
        return !h.contains('ct-docked') && h.contains('ct-browsing') && !!f
          && getComputedStyle(f).visibility !== 'hidden' && location.pathname !== '/watch'; }""", 6)
    record("(f6) close mini player returns to browsing", closed,
           str(safe_eval(page, "() => [location.pathname, document.documentElement.className]", "")))


HEADER_TOP = "() => { const h = document.getElementById('header-bar'); return h ? Math.round(h.getBoundingClientRect().bottom) : null; }"


def scroll_steps(page, dy, n=6):
    for _ in range(n):
        page.evaluate(f"() => window.scrollBy(0, {dy})")
        time.sleep(0.08)
    time.sleep(0.4)


def run_header_check(ctx):
    page = ctx.new_page()
    page.goto("https://m.youtube.com/results?search_query=music", wait_until="domcontentloaded")
    handle_consent(page)
    page.wait_for_selector("#header-bar", timeout=20000)
    wait_true(page, "() => document.body.scrollHeight > innerHeight * 2", 10)
    scroll_steps(page, 60)
    hidden = safe_eval(page, HEADER_TOP)
    scroll_steps(page, -20, 3)
    shown = safe_eval(page, HEADER_TOP)
    record("(h1) top bar hides on scroll down, returns on scroll up",
           hidden is not None and hidden <= 0 and shown is not None and shown > 0,
           f"bottom down={hidden} up={shown} scrollY={safe_eval(page, '() => scrollY')}")
    page.close()


MS_CAPTURE = """(() => {
  const ms = navigator.mediaSession;
  if (!ms) return;
  const orig = ms.setActionHandler.bind(ms);
  window.__ctMS = {};
  ms.setActionHandler = (a, fn) => { window.__ctMS[a] = fn; try { orig(a, fn); } catch (e) {} };
  window.__ctMSCapture = ms.setActionHandler;
})()"""

# Clean Tube's claim replaces the capture wrapper; the up-next video arrives with the watch-next data.
TRACK_READY = """() => navigator.mediaSession.setActionHandler !== window.__ctMSCapture
  && !!window.__ctMS.nexttrack && !!window.__ctMS.previoustrack
  && (() => { const w = document.querySelector('ytm-watch'); const r = w && w.data && w.data.contents
    && w.data.contents.singleColumnWatchNextResults; return !!(r && r.autoplay); })()"""

VID_PARAM = "() => new URLSearchParams(location.search).get('v')"


def run_track_check(ctx):
    page = ctx.new_page()
    open_watch(page, URL)
    has = wait_true(page, TRACK_READY, 20)
    safe_eval(page, "() => { const v = document.querySelector('video'); v.currentTime = 30; }")
    time.sleep(0.5)
    safe_eval(page, "() => window.__ctMS.previoustrack()")
    restarted = wait_true(page, "() => document.querySelector('video').currentTime < 5", 3)
    safe_eval(page, "() => window.__ctMS.nexttrack()")
    moved = wait_true(page, f"() => {{ const v = new URLSearchParams(location.search).get('v'); return !!v && v !== '{VID}'; }}", 10)
    record("(j1) lock-screen previous restarts, next plays the next video", has and restarted and moved,
           f"handlers={has} restarted={restarted} next={moved}")
    page.close()


FS_SPY = """() => {
  window.__ctFs = [];
  const wrap = (proto, name) => {
    const orig = proto[name];
    if (typeof orig !== 'function') return;
    proto[name] = function (...a) { window.__ctFs.push(name); return orig.apply(this, a); };
  };
  wrap(Element.prototype, 'requestFullscreen');
  wrap(HTMLVideoElement.prototype, 'webkitEnterFullscreen');
}"""


def run_fullscreen_check(ctx):
    page = ctx.new_page()
    open_watch(page, URL)
    wait_true(page, "() => { const v = document.querySelector('video'); return v && v.currentTime > 0.5; }", 15)
    time.sleep(1)
    safe_eval(page, FS_SPY)
    drag(page, -140)
    time.sleep(0.5)
    calls = safe_eval(page, "() => window.__ctFs", [])
    docked = safe_eval(page, "() => document.documentElement.classList.contains('ct-docked')", None)
    record("(k1) swipe up on the player goes fullscreen", bool(calls) and docked is False, f"calls={calls} docked={docked}")
    page.close()


def run_late_check(browser, dev):
    """Userscripts on iOS can inject after the inline player response; simulate that with planted ads."""
    ctx = browser.new_context(**dev, locale="en-US")
    ctx.add_cookies([{"name": "SOCS", "value": "CAI", "domain": ".youtube.com", "path": "/"}])
    page = ctx.new_page()
    reqs = []
    page.on("request", lambda r: reqs.append(r.url) if "/youtubei/v1/player" in r.url else None)
    open_watch(page, URL)
    wait_true(page, "() => { const v = document.querySelector('video'); return v && v.currentTime > 0.5; }", 10)
    safe_eval(page, "() => { window.ytInitialPlayerResponse.adPlacements = [{}]; }")
    n = len(reqs)
    page.evaluate("(src) => { (0, eval)(src); }", DIST.read_text(encoding="utf-8"))
    badge = safe_eval(page, "() => { const b = document.getElementById('ct-badge'); return b ? b.textContent : ''; }", "")
    record("(g0) badge reports late injection", "late" in badge and "ad-free" in badge, badge)
    end = time.time() + 12
    while time.time() < end and len(reqs) == n:
        time.sleep(0.25)
    reloaded = len(reqs) > n
    time.sleep(2)
    safe_eval(page, KICK)
    record("(g1) late injection with ads re-requests the video", reloaded and advancing(page)
           and safe_eval(page, "() => new URLSearchParams(location.search).get('v')") == VID)
    ctx.close()


if __name__ == "__main__":
    main()
