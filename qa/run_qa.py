#!/usr/bin/env python3
"""Playwright QA for Pass 3 @ 874 rooms."""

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
        lambda res: errors.append(f"HTTP {res.status} {res.url}") if res.status >= 400 else None,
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


def assert_not_black(page, label):
    sample = page.evaluate(
        """() => {
          const c = document.createElement('canvas');
          c.width = 32; c.height = 18;
          const ctx = c.getContext('2d');
          const plate = document.querySelector('[data-plate]');
          ctx.drawImage(plate, 0, 0, 32, 18);
          const data = ctx.getImageData(0, 0, 32, 18).data;
          let sum = 0;
          for (let i = 0; i < data.length; i += 4) sum += data[i] + data[i+1] + data[i+2];
          return sum / (32 * 18);
        }"""
    )
    if sample < 8:
        raise AssertionError(f"{label} plate looks like a black frame: {sample}")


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
    shot(page, f"{prefix}_exterior.png")
    assert_no_side_panels(page, f"{name} exterior")

    page.click("[data-hotspot='enter874']")
    wait_ready(page, "atrium")
    page.wait_for_timeout(250)
    shot(page, f"{prefix}_atrium.png")

    enter_room(page, "board")
    assert_not_black(page, f"{name} board")
    board = page.evaluate(
        """() => ({
          plate: document.querySelector('[data-plate]').getAttribute('src'),
          faders: document.querySelectorAll('.fader, .fader-bank').length,
          caption: document.getElementById('caption').hidden,
          title: document.querySelector('.caption-title')?.textContent || '',
          mike: Boolean(document.querySelector("[data-hotspot='mike-will']"))
        })"""
    )
    if "board-mike-desktop.jpg" not in (board["plate"] or ""):
        raise AssertionError(f"{name} board plate is not Mike: {board}")
    if board["faders"]:
        raise AssertionError(f"{name} board still has slider panel")
    if board["caption"] or "Mike" not in board["title"]:
        raise AssertionError(f"{name} board caption missing: {board}")
    if not board["mike"]:
        raise AssertionError(f"{name} board missing Mike hotspot")
    assert_no_side_panels(page, f"{name} board")
    shot(page, f"{prefix}_board.png")
    page.click("[data-hotspot='ssl-console']")
    page.wait_for_timeout(200)
    shot(page, f"{prefix}_board_console.png")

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
        browser = p.chromium.launch(
            headless=True, args=["--autoplay-policy=no-user-gesture-required"]
        )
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
