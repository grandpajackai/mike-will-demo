#!/usr/bin/env python3
"""Playwright QA for @ 874 cinematic world."""

from __future__ import annotations

import os
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = os.environ.get("QA_BASE", "http://127.0.0.1:8740")
OUT = Path(os.environ.get("QA_OUT", "/opt/cursor/artifacts"))
OUT.mkdir(parents=True, exist_ok=True)

VIEWPORTS = {
    "desktop": {"width": 1440, "height": 900},
    "mid": {"width": 1280, "height": 800},
    "mobile": {"width": 390, "height": 844},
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
    page.on(
        "console",
        lambda msg: errors.append(msg.text) if msg.type == "error" else None,
    )
    page.on(
        "response",
        lambda res: errors.append(f"HTTP {res.status} {res.url}")
        if res.status >= 400
        else None,
    )
    return errors


def shot(page, name):
    path = OUT / name
    page.screenshot(path=str(path), full_page=False)
    return path


def swipe(page, locator, dx, dy=0):
    box = locator.bounding_box()
    if not box:
        raise AssertionError("missing swipe target")
    x = box["x"] + box["width"] / 2
    y = box["y"] + box["height"] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + dx, y + dy, steps=10)
    page.mouse.up()


def hit_label(page, selector):
    return page.evaluate(
        """(selector) => {
          const el = document.querySelector(selector);
          if (!el) return { missing: true };
          const r = el.getBoundingClientRect();
          const x = r.left + r.width / 2;
          const y = r.top + r.height / 2;
          const hit = document.elementFromPoint(x, y);
          return {
            selector,
            x, y,
            hit: hit ? (hit.className || hit.tagName) : null,
            era: hit && hit.closest('[data-era]') ? hit.closest('[data-era]').dataset.era : null,
            product: hit && hit.closest('[data-product]') ? hit.closest('[data-product]').dataset.product : null,
            channel: hit && hit.closest('[data-channel]') ? hit.closest('[data-channel]').dataset.channel : null
          };
        }""",
        selector,
    )


def assert_changed(before, after, label):
    if before == after:
        raise AssertionError(f"{label} did not change: {before}")


def run_viewport(browser, name, size):
    context = browser.new_context(viewport=size, has_touch=name == "mobile")
    page = context.new_page()
    errors = attach_errors(page)
    prefix = "mobile" if name == "mobile" else "desktop"
    save_named = name in ("desktop", "mobile")

    page.goto(BASE + "/", wait_until="networkidle")
    wait_ready(page, "exterior")
    page.wait_for_timeout(350)
    if name == "mobile":
        sign = page.evaluate(
            """() => {
              const plate = document.querySelector('[data-plate]');
              const r = plate.getBoundingClientRect();
              return { left: r.left, right: r.right, width: innerWidth, pos: getComputedStyle(plate).objectPosition };
            }"""
        )
        if sign["left"] > 0.5 or sign["right"] < sign["width"] - 0.5:
            raise AssertionError(f"mobile exterior plate does not cover viewport: {sign}")
    if save_named:
        shot(page, f"{prefix}_exterior.png")

    page.click("[data-hotspot='enter874']")
    wait_ready(page, "atrium")
    page.wait_for_timeout(350)
    if save_named:
        shot(page, f"{prefix}_atrium.png")

    # THE BOARD: click and drag must change channel / fader state
    page.click("[data-hotspot='board']")
    wait_ready(page, "board")
    page.wait_for_timeout(300)
    humble = page.locator(".fader[data-channel='humble']")
    hit = hit_label(page, ".fader[data-channel='humble']")
    if hit.get("channel") != "humble":
        raise AssertionError(f"{name} board fader not hittable: {hit}")
    before_channel = page.evaluate("() => document.body.dataset.channel")
    humble.click()
    page.wait_for_timeout(200)
    after_click = page.evaluate("() => document.body.dataset.channel")
    if after_click != "humble":
        raise AssertionError(f"{name} board click did not select HUMBLE: {after_click}")
    box = humble.bounding_box()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] * 0.82)
    page.mouse.down()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] * 0.18, steps=8)
    page.mouse.up()
    page.wait_for_timeout(200)
    after_level = float(page.locator(".fader[data-channel='humble']").get_attribute("data-level"))
    if after_level < 0.7:
        raise AssertionError(f"{name} board drag did not raise fader: {after_level}")
    overlap = page.evaluate(
        """() => {
          const drawer = document.getElementById('drawer').getBoundingClientRect();
          const bank = document.querySelector('.fader-bank').getBoundingClientRect();
          const vu = document.querySelector('.vu-bridge').getBoundingClientRect();
          const hits = (a, b) => !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
          const cs = getComputedStyle(document.getElementById('drawer'));
          return {
            faders: hits(drawer, bank),
            vu: hits(drawer, vu),
            z: Number(cs.zIndex),
            bankZ: Number(getComputedStyle(document.querySelector('.interact')).zIndex),
            bg: cs.backgroundColor
          };
        }"""
    )
    if overlap["faders"] or overlap["vu"]:
        raise AssertionError(f"{name} board drawer overlaps console: {overlap}")
    if overlap["z"] <= overlap["bankZ"]:
        raise AssertionError(f"{name} board drawer z-index is not above faders: {overlap}")
    if save_named:
        shot(page, f"{prefix}_board_active.png")
    page.click("#back")
    wait_ready(page, "atrium")

    # THE VAULT: click era, open 2018 drive, swipe eras
    page.click("[data-hotspot='vault']")
    wait_ready(page, "vault")
    page.wait_for_timeout(300)
    target_era = page.evaluate(
        """() => {
          const current = document.body.dataset.era;
          for (const el of document.querySelectorAll('.vault-node')) {
            const r = el.getBoundingClientRect();
            const x = Math.min(innerWidth - 8, Math.max(8, r.left + r.width / 2));
            const y = r.top + r.height / 2;
            if (r.right < 8 || r.left > innerWidth - 8 || y < 10 || y > innerHeight - 10) continue;
            const hit = document.elementFromPoint(x, y);
            if (hit && hit.closest('.vault-node') && el.dataset.era !== current) return el.dataset.era;
          }
          return null;
        }"""
    )
    if not target_era:
        raise AssertionError(f"{name} vault has no hittable alternate era")
    page.click(f".vault-node[data-era='{target_era}']")
    page.wait_for_timeout(200)
    if page.evaluate("() => document.body.dataset.era") != target_era:
        raise AssertionError(f"{name} vault click did not open {target_era}")
    if not page.locator("#drawer h2").inner_text().strip():
        raise AssertionError(f"{name} vault drawer did not show era details")
    page.click(".pedestal-hit")
    page.wait_for_timeout(200)
    if page.evaluate("() => document.body.dataset.era") != "drive":
        raise AssertionError(f"{name} vault pedestal did not open 2018 drive")
    if "hard drive" not in page.locator("#drawer h2").inner_text().lower():
        raise AssertionError(f"{name} vault drawer did not show hard drive")
    before_era = page.evaluate("() => document.body.dataset.era")
    swipe(page, page.locator(".vault-timeline"), -90)
    page.wait_for_timeout(250)
    after_swipe = page.evaluate("() => document.body.dataset.era")
    assert_changed(before_era, after_swipe, f"{name} vault swipe")
    if save_named:
        shot(page, f"{prefix}_vault_active.png")
    page.click("#back")
    wait_ready(page, "atrium")

    # THE PRO SHOP: click garment, switch colorway, swipe lookbook, inspect counter
    page.click("[data-hotspot='proshop']")
    wait_ready(page, "proshop")
    page.wait_for_timeout(300)
    polo_hit = hit_label(page, ".shop-card[data-group='polo']")
    if not polo_hit.get("product"):
        target_group = page.evaluate(
            """() => {
              for (const el of document.querySelectorAll('.shop-card')) {
                const r = el.getBoundingClientRect();
                const x = r.left + r.width / 2;
                const y = r.top + r.height / 2;
                if (x < 10 || x > innerWidth - 10) continue;
                const hit = document.elementFromPoint(x, y);
                if (hit && hit.closest('.shop-card')) return el.dataset.group;
              }
              return null;
            }"""
        )
        if not target_group:
            raise AssertionError(f"{name} pro shop card blocked: {polo_hit}")
        page.click(f".shop-card[data-group='{target_group}']")
    else:
        page.click(".shop-card[data-group='polo']")
    page.wait_for_timeout(200)
    clicked_product = page.evaluate("() => document.body.dataset.product")
    if not clicked_product:
        raise AssertionError(f"{name} pro shop click did not select a garment")
    white = page.locator(".colorway[data-product='polo-white']")
    if white.count() and clicked_product in ("polo-black", "polo-white"):
        white.click()
        page.wait_for_timeout(200)
        if page.evaluate("() => document.body.dataset.product") != "polo-white":
            raise AssertionError(f"{name} pro shop colorway did not switch to white")
    before_product = page.evaluate("() => document.body.dataset.product")
    swipe(page, page.locator(".shop-lookbook"), -110)
    page.wait_for_timeout(250)
    after_product = page.evaluate("() => document.body.dataset.product")
    assert_changed(before_product, after_product, f"{name} pro shop swipe")
    page.click(".counter-hit")
    page.wait_for_timeout(200)
    product = page.evaluate("() => document.body.dataset.product")
    if product != "hard-drive":
        raise AssertionError(f"{name} counter did not inspect MWM hard drive tee: {product}")
    coverage = page.evaluate(
        """() => {
          const plate = document.querySelector('[data-plate]');
          const video = document.querySelector('.reel.is-on');
          const media = (video && getComputedStyle(video).opacity !== '0') ? video : plate;
          const r = media.getBoundingClientRect();
          const stage = document.getElementById('stage');
          return {
            left: r.left,
            right: r.right,
            width: innerWidth,
            stageScroll: stage.scrollLeft,
            frameLeft: document.getElementById('frame').getBoundingClientRect().left
          };
        }"""
    )
    if coverage["left"] > 0.5 or coverage["right"] < coverage["width"] - 0.5 or coverage["stageScroll"] or coverage["frameLeft"] < -0.5:
        raise AssertionError(f"{name} pro shop media does not cover viewport: {coverage}")
    if save_named:
        shot(page, f"{prefix}_proshop_active.png")

    page.keyboard.press("Escape")
    page.wait_for_timeout(150)
    page.click("#back")
    wait_ready(page, "atrium")
    page.go_back()
    wait_ready(page, "exterior")

    page.goto(BASE + "/walkthrough/", wait_until="networkidle")
    if save_named:
        shot(page, f"{prefix}_walkthrough.png")
    leak = page.goto(BASE + "/", wait_until="domcontentloaded")
    body = page.content()
    if "Gil Marketing" in body:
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
