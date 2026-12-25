#!/usr/bin/env python3
"""Playwright QA for Pass 5 @ 874 flagship exterior and Control Room A."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = os.environ.get("QA_BASE", "http://127.0.0.1:8740")
OUT = Path(os.environ.get("QA_OUT", "/opt/cursor/artifacts"))
OUT.mkdir(parents=True, exist_ok=True)

VIEWPORTS = {
    "1440": {"width": 1440, "height": 900},
    "1280": {"width": 1280, "height": 800},
    "390": {"width": 390, "height": 844},
}


def wait_ready(page, scene, timeout=45000):
    page.wait_for_function(
        """(scene) => document.body.dataset.scene === scene && document.body.dataset.ready === 'true'""",
        arg=scene,
        timeout=timeout,
    )


def attach_errors(page):
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
    page.on(
        "response",
        lambda res: errors.append(f"HTTP {res.status} {res.url}")
        if res.status >= 400 and not res.url.endswith("/favicon.ico")
        else None,
    )
    page.on(
        "console",
        lambda msg: errors.remove(msg.text)
        if msg.type == "error"
        and "404" in msg.text
        and "favicon" in (msg.location or {}).get("url", "")
        and msg.text in errors
        else None,
    )
    return errors


def shot(page, name):
    path = OUT / name
    page.screenshot(path=str(path), full_page=False)
    return path


def assert_no_side_panels(page, label):
    found = page.evaluate(
        """() => {
          const bad = [];
          if (document.querySelector('.drawer, .fader-bank, .shop-lookbook, .vault-timeline, .strip, .menu')) {
            bad.push('legacy-panel');
          }
          const caption = document.getElementById('caption');
          if (caption && !caption.hidden) {
            const cs = getComputedStyle(caption);
            if (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent') {
              bad.push('caption-bg:' + cs.backgroundColor);
            }
          }
          return bad;
        }"""
    )
    if found:
        raise AssertionError(f"{label} still has side panels or boxed caption: {found}")


def sample_media(page, selector):
    return page.evaluate(
        """(selector) => {
          const el = document.querySelector(selector);
          if (!el) return 0;
          const c = document.createElement('canvas');
          c.width = 32; c.height = 18;
          const ctx = c.getContext('2d');
          ctx.drawImage(el, 0, 0, 32, 18);
          const data = ctx.getImageData(0, 0, 32, 18).data;
          let sum = 0;
          for (let i = 0; i < data.length; i += 4) sum += data[i] + data[i+1] + data[i+2];
          return sum / (32 * 18);
        }""",
        selector,
    )


def stage_brightness(page):
    return page.evaluate(
        """() => {
          const layers = [
            ...document.querySelectorAll('video.reel.is-on, img.hold.is-on, img.plate.is-on, [data-plate]')
          ];
          let best = 0;
          for (const el of layers) {
            const c = document.createElement('canvas');
            c.width = 32; c.height = 18;
            const ctx = c.getContext('2d');
            try { ctx.drawImage(el, 0, 0, 32, 18); } catch (err) { continue; }
            const data = ctx.getImageData(0, 0, 32, 18).data;
            let sum = 0;
            for (let i = 0; i < data.length; i += 4) sum += data[i] + data[i+1] + data[i+2];
            best = Math.max(best, sum / (32 * 18));
          }
          return best;
        }"""
    )


def assert_not_black(page, label):
    sample = sample_media(page, "[data-plate]")
    if sample < 8:
        raise AssertionError(f"{label} plate looks like a black frame: {sample}")
    live = page.evaluate(
        """() => {
          const videos = [...document.querySelectorAll('video.reel.is-on')];
          return videos.map(v => v.getAttribute('src') || v.currentSrc || '');
        }"""
    )
    if live:
        video_sample = sample_media(page, "video.reel.is-on")
        if video_sample < 8:
            raise AssertionError(f"{label} living video looks like a black frame: {video_sample}")
    visible = stage_brightness(page)
    if visible < 8:
        raise AssertionError(f"{label} visible stage looks like a black frame: {visible}")


def assert_open_plates_load(page, label):
    result = page.evaluate(
        """async () => {
          const files = [
            'assets/images/exterior-874-open-desktop.png',
            'assets/images/exterior-874-open-mobile.png'
          ];
          const out = [];
          for (const src of files) {
            const img = new Image();
            img.src = src;
            await img.decode();
            const c = document.createElement('canvas');
            c.width = 32; c.height = 18;
            const ctx = c.getContext('2d');
            ctx.drawImage(img, 0, 0, 32, 18);
            const data = ctx.getImageData(0, 0, 32, 18).data;
            let sum = 0;
            for (let i = 0; i < data.length; i += 4) sum += data[i] + data[i+1] + data[i+2];
            out.push({ src, w: img.naturalWidth, h: img.naturalHeight, avg: sum / (32 * 18) });
          }
          return out;
        }"""
    )
    for item in result:
        if item["w"] < 700 or item["h"] < 700 or item["avg"] < 8:
            raise AssertionError(f"{label} open plate failed: {item}")


def enter_atrium_checking_frames(page, label):
    page.click("[data-hotspot='enter874']")
    saw_arrival = False
    deadline_ms = 20000
    elapsed = 0
    while elapsed < deadline_ms:
        state = page.evaluate(
            """() => ({
              scene: document.body.dataset.scene,
              ready: document.body.dataset.ready,
              live: [...document.querySelectorAll('video.reel.is-on')].map(v => v.currentSrc || v.getAttribute('src') || '')
            })"""
        )
        visible = stage_brightness(page)
        if visible < 8:
            raise AssertionError(f"{label} black frame during arrival: {visible} {state}")
        if any("arrival-walkin-desktop.mp4" in src for src in state["live"]):
            saw_arrival = True
        if state["scene"] == "atrium" and state["ready"] == "true":
            break
        page.wait_for_timeout(180)
        elapsed += 180
    else:
        raise AssertionError(f"{label} arrival never reached atrium")
    if not saw_arrival:
        raise AssertionError(f"{label} arrival-walkin-desktop.mp4 never became visible")
    wait_ready(page, "atrium")
    assert_not_black(page, f"{label} atrium after arrival")


def wait_board_video(page, timeout=20000, mobile=False):
    page.wait_for_function(
        """(mobile) => {
          const want = mobile ? 'board-idle-mobile.mp4' : 'board-idle-desktop.mp4';
          const wantWidth = mobile ? 720 : 1280;
          const videos = [...document.querySelectorAll('video.reel')];
          return videos.some(v =>
            (v.currentSrc || v.getAttribute('src') || '').includes(want) &&
            v.classList.contains('is-on') &&
            v.readyState >= 2 &&
            v.paused === false &&
            v.videoWidth === wantWidth
          );
        }""",
        arg=mobile,
        timeout=timeout,
    )


def board_video_state(page):
    return page.evaluate(
        """() => {
          const videos = [...document.querySelectorAll('video.reel')];
          const live = videos.find(v => v.classList.contains('is-on')) || videos[0];
          const plate = document.querySelector('[data-plate]');
          return {
            src: live ? (live.currentSrc || live.getAttribute('src') || '') : '',
            readyState: live ? live.readyState : 0,
            paused: live ? live.paused : true,
            videoWidth: live ? live.videoWidth : 0,
            currentTime: live ? live.currentTime : 0,
            playbackRate: live ? live.playbackRate : 0,
            loop: live ? live.loop : null,
            visible: Boolean(live && live.classList.contains('is-on') && getComputedStyle(live).opacity !== '0'),
            plate: plate ? plate.getAttribute('src') : '',
            plateOn: Boolean(plate && plate.classList.contains('is-on'))
          };
        }"""
    )


def assert_board_living(page, label, mobile=False):
    wait_board_video(page, mobile=mobile)
    first = board_video_state(page)
    want_video = "board-idle-mobile.mp4" if mobile else "board-idle-desktop.mp4"
    want_plate = "board-mike-mobile.jpg" if mobile else "board-mike-desktop.jpg"
    want_width = 720 if mobile else 1280
    if want_video not in first["src"]:
        raise AssertionError(f"{label} board video src wrong: {first}")
    if first["readyState"] < 2 or first["paused"] or first["videoWidth"] != want_width:
        raise AssertionError(f"{label} board video not playing: {first}")
    if first["playbackRate"] < 0:
        raise AssertionError(f"{label} board video is reversing: {first}")
    if want_plate not in (first["plate"] or "") or not first["plateOn"]:
        raise AssertionError(f"{label} board poster plate missing under video: {first}")
    if not first["visible"]:
        raise AssertionError(f"{label} board video is not visible: {first}")
    page.wait_for_timeout(700)
    second = board_video_state(page)
    advanced = second["currentTime"] > first["currentTime"] + 0.12
    wrapped = first["currentTime"] > 4.4 and second["currentTime"] < 1.6
    if not (advanced or wrapped):
        raise AssertionError(f"{label} board video currentTime not advancing: {first} -> {second}")
    if second["paused"] or second["readyState"] < 2:
        raise AssertionError(f"{label} board video stopped: {second}")
    assert_not_black(page, label)


def visible_click_point(box, size):
    if not box:
        return None
    left = max(box["x"], 8)
    right = min(box["x"] + box["width"], size["width"] - 8)
    top = max(box["y"], 8)
    bottom = min(box["y"] + box["height"], size["height"] - 8)
    if right - left < 10 or bottom - top < 10:
        return None
    return (left + right) / 2, (top + bottom) / 2


def hotspot_on_screen(box, size):
    return visible_click_point(box, size) is not None


def pan_board_toward(page, hotspot_id, size):
    box = page.locator(f"[data-hotspot='{hotspot_id}']").bounding_box()
    if hotspot_on_screen(box, size):
        return
    start_x = size["width"] * 0.5
    start_y = size["height"] * 0.28
    target_x = size["width"] * (0.12 if box and box["x"] > size["width"] / 2 else 0.88)
    page.mouse.move(start_x, start_y)
    page.mouse.down()
    page.mouse.move(target_x, start_y, steps=14)
    page.mouse.up()
    page.wait_for_timeout(180)


def click_hotspot(page, hotspot_id, size=None):
    if size:
        pan_board_toward(page, hotspot_id, size)
        pan_board_toward(page, hotspot_id, size)
    viewport = size or {"width": 10000, "height": 10000}
    box = page.locator(f"[data-hotspot='{hotspot_id}']").bounding_box()
    point = visible_click_point(box, viewport)
    if not point:
        raise AssertionError(f"hotspot {hotspot_id} is not hittable: {box}")
    page.mouse.click(point[0], point[1])
    page.wait_for_timeout(220)


def caption_text(page):
    return page.evaluate(
        """() => ({
          hidden: document.getElementById('caption').hidden,
          eyebrow: document.querySelector('.caption-eyebrow')?.textContent || '',
          title: document.querySelector('.caption-title')?.textContent || '',
          secondary: document.querySelector('.caption-secondary')?.textContent || '',
          bg: getComputedStyle(document.getElementById('caption')).backgroundColor
        })"""
    )


def blue_wash(path, size):
    raw = path.with_suffix(".rgb")
    subprocess.check_call(
        ["ffmpeg", "-y", "-i", str(path), "-f", "rawvideo", "-pix_fmt", "rgb24", str(raw)],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    data = raw.read_bytes()
    raw.unlink(missing_ok=True)
    width, height = size["width"], size["height"]
    blue = 0
    samples = 0
    for y in range(int(height * 0.62), height, 4):
        for x in range(0, int(width * 0.42), 4):
            i = (y * width + x) * 3
            r, g, b = data[i], data[i + 1], data[i + 2]
            samples += 1
            if b > r + 40 and b > g + 30 and b > 70:
                blue += 1
    return samples and blue / samples > 0.18


def enter_room(page, room):
    page.goto(BASE + "/#" + room, wait_until="networkidle")
    wait_ready(page, room)
    page.wait_for_timeout(400)


def run_viewport(browser, name, size):
    context = browser.new_context(viewport=size, has_touch=name == "390")
    page = context.new_page()
    errors = attach_errors(page)
    prefix = f"vp{name}"

    page.goto(BASE + "/", wait_until="networkidle")
    wait_ready(page, "exterior")
    page.wait_for_timeout(250)
    exterior = page.evaluate(
        """() => ({
          plate: document.querySelector('[data-plate]').getAttribute('src') || '',
          enter: Boolean(document.querySelector("[data-hotspot='enter874']"))
        })"""
    )
    expect_plate = "exterior-874-mobile.png" if name == "390" else "exterior-874-desktop.png"
    if expect_plate not in exterior["plate"] or not exterior["enter"]:
        raise AssertionError(f"{name} closed exterior plate wrong: {exterior}")
    assert_not_black(page, f"{name} exterior closed")
    assert_open_plates_load(page, f"{name} exterior")
    shot(page, f"{prefix}_exterior.png")
    shot(page, f"{name}_exterior_flagship.png")
    assert_no_side_panels(page, f"{name} exterior")

    enter_atrium_checking_frames(page, f"{name} arrival")
    page.wait_for_timeout(250)
    shot(page, f"{prefix}_atrium.png")

    enter_room(page, "board")
    assert_board_living(page, f"{name} board", mobile=name == "390")
    board = page.evaluate(
        """() => ({
          plate: document.querySelector('[data-plate]').getAttribute('src'),
          faders: document.querySelectorAll('.fader, .fader-bank').length,
          caption: document.getElementById('caption').hidden,
          title: document.querySelector('.caption-title')?.textContent || '',
          mike: Boolean(document.querySelector("[data-hotspot='mike-will']")),
          ssl: Boolean(document.querySelector("[data-hotspot='ssl-console']")),
          plaques: Boolean(document.querySelector("[data-hotspot='plaque-wall']")),
          monitors: Boolean(document.querySelector("[data-hotspot='studio-monitors']"))
        })"""
    )
    expect_board_plate = "board-mike-mobile.jpg" if name == "390" else "board-mike-desktop.jpg"
    if expect_board_plate not in (board["plate"] or ""):
        raise AssertionError(f"{name} board plate is not Mike: {board}")
    if board["faders"]:
        raise AssertionError(f"{name} board still has slider panel")
    if board["caption"] or "Mike" not in board["title"]:
        raise AssertionError(f"{name} board caption missing: {board}")
    if not (board["mike"] and board["ssl"] and board["plaques"] and board["monitors"]):
        raise AssertionError(f"{name} board missing studio hotspots: {board}")
    assert_no_side_panels(page, f"{name} board")
    shot(page, f"{prefix}_board.png")
    if name == "1440":
        shot(page, "1440_board_living.png")
    if name == "390":
        shot(page, "390_board_living.png")

    stations = [
        ("mike-will", "Mike WiLL Made-It"),
        ("ssl-console", "HUMBLE."),
        ("plaque-wall", "plaque wall"),
        ("studio-monitors", "Main monitors"),
    ]
    for hotspot_id, expected in stations:
        click_hotspot(page, hotspot_id, size)
        cap = caption_text(page)
        haystack = (cap["title"] + " " + cap["eyebrow"] + " " + cap["secondary"]).lower()
        if cap["hidden"] or expected.lower() not in haystack:
            raise AssertionError(f"{name} {hotspot_id} caption mismatch: {cap}")
        if cap["bg"] not in ("rgba(0, 0, 0, 0)", "transparent"):
            raise AssertionError(f"{name} {hotspot_id} caption is boxed: {cap}")
        assert_no_side_panels(page, f"{name} board {hotspot_id}")
        assert_board_living(page, f"{name} board after {hotspot_id}", mobile=name == "390")
    shot(page, f"{prefix}_board_console.png")
    if name == "1440":
        shot(page, "1440_board_station.png")

    enter_room(page, "proshop")
    page.wait_for_timeout(500)
    shop = page.evaluate(
        """() => ({
          plate: document.querySelector('[data-plate]').getAttribute('src'),
          count: document.body.dataset.garmentCount,
          canvas: !document.getElementById('rack').hidden,
          lookbook: document.querySelectorAll('.shop-lookbook, .shop-card').length
        })"""
    )
    if "proshop-rack-room.jpg" not in (shop["plate"] or ""):
        raise AssertionError(f"{name} pro shop plate wrong: {shop}")
    if shop["count"] != "8" or not shop["canvas"] or shop["lookbook"]:
        raise AssertionError(f"{name} pro shop rack incomplete: {shop}")
    shot(page, f"{prefix}_proshop_idle.png")

    rack = page.locator("#rack")
    box = rack.bounding_box()
    page.mouse.move(box["x"] + box["width"] * 0.42, box["y"] + box["height"] * 0.48)
    page.mouse.down()
    page.mouse.move(box["x"] + box["width"] * 0.52, box["y"] + box["height"] * 0.48, steps=12)
    page.wait_for_timeout(180)
    shot(page, f"{prefix}_proshop_slide.png")
    page.mouse.up()
    page.wait_for_timeout(320)

    page.mouse.move(box["x"] + box["width"] * 0.42, box["y"] + box["height"] * 0.48)
    page.mouse.down()
    page.mouse.move(box["x"] + box["width"] * 0.42, box["y"] + box["height"] * 0.62, steps=10)
    page.mouse.up()
    page.wait_for_timeout(420)
    inspected = page.evaluate("() => document.body.dataset.inspect")
    if inspected != "garment":
        page.mouse.click(box["x"] + box["width"] * 0.42, box["y"] + box["height"] * 0.5)
        page.wait_for_timeout(420)
        inspected = page.evaluate("() => document.body.dataset.inspect")
    if inspected != "garment":
        raise AssertionError(f"{name} pro shop inspect failed: {inspected}")
    if page.locator("#caption").is_hidden():
        raise AssertionError(f"{name} inspect caption missing")
    shot(page, f"{prefix}_proshop_inspect.png")
    page.keyboard.press("Escape")
    page.wait_for_timeout(200)

    enter_room(page, "vault")
    page.wait_for_timeout(400)
    vault = page.evaluate(
        """() => ({
          plate: document.querySelector('[data-plate]').getAttribute('src'),
          covers: [...document.querySelectorAll('.shop-cover')].filter(el => el.style.display !== 'none').length,
          edge: Boolean(document.querySelector('img.shop-edge')),
          bins: document.querySelectorAll('.shop-bin').length,
          drive: Boolean(document.querySelector("[data-hotspot='hard-drive-2018']")),
          gLeft: Boolean(document.querySelector("[data-hotspot='grammy-wall-left']")),
          gRight: Boolean(document.querySelector("[data-hotspot='grammy-wall-right']")),
          timeline: document.querySelectorAll('.vault-timeline').length
        })"""
    )
    expect = 3 if name == "390" else 5
    if "vault-archive-room.jpg" not in (vault["plate"] or ""):
        raise AssertionError(f"{name} vault plate wrong: {vault}")
    if vault["covers"] != expect or not vault["edge"] or vault["timeline"]:
        raise AssertionError(f"{name} vault crate incomplete: {vault}")
    if not (vault["drive"] and vault["gLeft"] and vault["gRight"]):
        raise AssertionError(f"{name} vault trophy hotspots missing: {vault}")
    shot(page, f"{prefix}_vault_idle.png")

    cover = page.locator(".shop-cover").nth(1)
    cbox = cover.bounding_box()
    if not cbox:
        raise AssertionError(f"{name} vault cover not hittable")
    rest_top = cbox["y"]
    page.mouse.move(cbox["x"] + cbox["width"] / 2, cbox["y"] + cbox["height"] / 2)
    page.mouse.down()
    page.mouse.move(cbox["x"] + cbox["width"] / 2, cbox["y"] + cbox["height"] / 2 - 78, steps=10)
    page.wait_for_timeout(180)
    lifted_top = page.evaluate(
        """() => {
          const open = [...document.querySelectorAll('.shop-cover')].find(el => el.classList.contains('is-lifted') || el.classList.contains('is-open'));
          return open ? open.getBoundingClientRect().top : null;
        }"""
    )
    if lifted_top is None or lifted_top > rest_top - 24:
        raise AssertionError(f"{name} vault mid-lift did not raise the sleeve: {lifted_top} from {rest_top}")
    shot(page, f"{prefix}_vault_lift.png")
    page.mouse.up()
    page.wait_for_timeout(700)
    shot(page, f"{prefix}_vault_open.png")
    mode = page.evaluate("() => document.body.dataset.vaultMode")
    if mode not in ("open", "lift", "handoff"):
        raise AssertionError(f"{name} vault did not open: {mode}")

    other = page.locator(".shop-cover").nth(0)
    obox = other.bounding_box()
    if obox:
        page.mouse.click(obox["x"] + obox["width"] / 2, obox["y"] + min(obox["height"] * 0.28, 36))
        page.wait_for_timeout(140)
        handoff = page.evaluate("() => document.body.dataset.vaultMode")
        if handoff not in ("handoff", "lift", "open"):
            raise AssertionError(f"{name} vault handoff failed: {handoff}")
        shot(page, f"{prefix}_vault_handoff.png")
        page.wait_for_timeout(500)

    page.keyboard.press("Escape")
    page.wait_for_timeout(250)
    drive = page.locator("[data-hotspot='hard-drive-2018']")
    box = drive.bounding_box()
    if not box or box["x"] > size["width"] - 8 or box["x"] + box["width"] < 8:
        page.mouse.move(size["width"] * 0.7, size["height"] * 0.35)
        page.mouse.down()
        page.mouse.move(size["width"] * 0.2, size["height"] * 0.35, steps=12)
        page.mouse.up()
        page.wait_for_timeout(200)
        box = drive.bounding_box()
    if not box:
        raise AssertionError(f"{name} hard drive hotspot missing after pan")
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.wait_for_timeout(200)
    title = page.locator(".caption-title").inner_text()
    if "hard drive" not in title.lower():
        raise AssertionError(f"{name} hard drive caption missing: {title}")
    drive_path = shot(page, f"{prefix}_vault_drive.png")
    if blue_wash(drive_path, size):
        raise AssertionError(f"{name} vault crate lip washed blue after pan")
    assert_no_side_panels(page, f"{name} vault")

    page.click("#back")
    wait_ready(page, "atrium")
    page.wait_for_timeout(250)
    atrium = page.evaluate(
        """() => ({
          scene: document.body.dataset.scene,
          board: Boolean(document.querySelector("[data-hotspot='board']")),
          vault: Boolean(document.querySelector("[data-hotspot='vault']")),
          proshop: Boolean(document.querySelector("[data-hotspot='proshop']"))
        })"""
    )
    if atrium["scene"] != "atrium" or not (atrium["board"] and atrium["vault"] and atrium["proshop"]):
        raise AssertionError(f"{name} back navigation to atrium failed: {atrium}")
    shot(page, f"{prefix}_atrium_return.png")

    page.click("#back")
    wait_ready(page, "exterior")
    page.wait_for_timeout(250)
    exited = page.evaluate(
        """() => ({
          scene: document.body.dataset.scene,
          plate: document.querySelector('[data-plate]').getAttribute('src') || '',
          enter: Boolean(document.querySelector("[data-hotspot='enter874']"))
        })"""
    )
    if exited["scene"] != "exterior" or expect_plate not in exited["plate"] or not exited["enter"]:
        raise AssertionError(f"{name} exit navigation to exterior failed: {exited}")
    assert_not_black(page, f"{name} exterior after exit")
    shot(page, f"{prefix}_exterior_return.png")

    page.goto(BASE + "/walkthrough/", wait_until="networkidle")
    shot(page, f"{prefix}_walkthrough.png")
    body = page.content()
    if "Control Room A" not in body or "board-mike-desktop.jpg" not in body:
        raise AssertionError(f"{name} walkthrough missing Pass 3 rooms")

    leak = page.goto(BASE + "/", wait_until="domcontentloaded")
    if "Gil Marketing" in page.content():
        raise AssertionError("agency copy leaked onto /")

    real_errors = [
        err
        for err in errors
        if "favicon" not in err.lower() and "Download the React DevTools" not in err
    ]
    context.close()
    return real_errors


def main():
    failures = []
    with sync_playwright() as p:
        launch_kwargs = {
            "headless": True,
            "args": ["--autoplay-policy=no-user-gesture-required"],
        }
        chrome_bin = os.environ.get("PLAYWRIGHT_CHROME_PATH") or (
            "/usr/bin/google-chrome" if os.path.exists("/usr/bin/google-chrome") else None
        )
        if chrome_bin:
            launch_kwargs["executable_path"] = chrome_bin
        browser = p.chromium.launch(**launch_kwargs)
        for name, size in VIEWPORTS.items():
            try:
                errors = run_viewport(browser, name, size)
                if errors:
                    failures.append(f"{name} console/network: {errors}")
                else:
                    print(f"{name}: ok")
            except Exception as exc:
                failures.append(f"{name}: {exc}")
                print(f"{name}: FAIL {exc}")
        browser.close()
    if failures:
        print("FAILURES:")
        for item in failures:
            print(" -", item)
        sys.exit(1)
    print("all viewports passed")


if __name__ == "__main__":
    main()
