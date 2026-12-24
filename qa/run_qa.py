#!/usr/bin/env python3
"""Playwright QA for @ 874 cinematic world."""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = os.environ.get("QA_BASE", "http://127.0.0.1:8740")
OUT = Path(os.environ.get("QA_OUT", "/tmp/qa-shots"))
OUT.mkdir(parents=True, exist_ok=True)

VIEWPORTS = {
    "desktop": {"width": 1440, "height": 900},
    "mobile": {"width": 390, "height": 844},
}


def is_black_frame(page) -> bool:
    return page.evaluate(
        """() => {
          const canvas = document.createElement('canvas');
          canvas.width = 48;
          canvas.height = 48;
          const ctx = canvas.getContext('2d');
          const plate = document.querySelector('[data-plate]');
          const hold = document.querySelector('[data-hold]');
          const videos = [...document.querySelectorAll('video')];
          const visibleVideo = videos.find((v) => v.classList.contains('is-on') && v.readyState >= 2);
          try {
            if (visibleVideo) ctx.drawImage(visibleVideo, 0, 0, 48, 48);
            else if (hold && hold.classList.contains('is-on') && hold.naturalWidth) ctx.drawImage(hold, 0, 0, 48, 48);
            else if (plate && plate.naturalWidth) ctx.drawImage(plate, 0, 0, 48, 48);
            else return true;
          } catch (err) {
            return false;
          }
          const data = ctx.getImageData(0, 0, 48, 48).data;
          let dark = 0;
          for (let i = 0; i < data.length; i += 4) {
            if (data[i] < 8 && data[i+1] < 8 && data[i+2] < 8) dark += 1;
          }
          return dark / (48 * 48) > 0.96;
        }"""
    )


def wait_ready(page, scene, timeout=20000):
    page.wait_for_function(
        """(scene) => document.body.dataset.scene === scene && document.body.dataset.ready === 'true'""",
        arg=scene,
        timeout=timeout,
    )


def collect_black_samples(page, bucket):
    if is_black_frame(page):
        bucket.append(page.evaluate("() => document.body.dataset.scene"))


def run_viewport(browser, name, size, report):
    context = browser.new_context(viewport=size, device_scale_factor=1)
    page = context.new_page()
    console_errors = []
    page_errors = []
    not_found = []

    page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
    page.on("pageerror", lambda err: page_errors.append(str(err)))
    page.on(
        "response",
        lambda res: not_found.append(res.url) if res.status == 404 else None,
    )

    page.goto(BASE + "/", wait_until="networkidle")
    wait_ready(page, "exterior")
    page.wait_for_timeout(420)
    page.screenshot(path=str(OUT / f"{name}_exterior.png"), full_page=False)

    blacks = []
    page.click("[data-hotspot='enter874']")
    for _ in range(18):
        page.wait_for_timeout(350)
        collect_black_samples(page, blacks)
        if page.evaluate("() => document.body.dataset.scene") == "atrium" and page.evaluate(
            "() => document.body.dataset.ready"
        ) == "true":
            break
    wait_ready(page, "atrium", timeout=25000)
    page.wait_for_timeout(420)
    page.screenshot(path=str(OUT / f"{name}_atrium.png"), full_page=False)

    for room, shot in (("board", "board"), ("vault", "vault"), ("proshop", "proshop")):
        page.click(f"[data-hotspot='{room}']")
        for _ in range(18):
            page.wait_for_timeout(350)
            collect_black_samples(page, blacks)
            if page.evaluate("() => document.body.dataset.scene") == room and page.evaluate(
                "() => document.body.dataset.ready"
            ) == "true":
                break
        wait_ready(page, room, timeout=25000)
        page.wait_for_timeout(420)
        page.screenshot(path=str(OUT / f"{name}_{shot}.png"), full_page=False)
        page.click("#back")
        wait_ready(page, "atrium", timeout=15000)
        collect_black_samples(page, blacks)

    page.goto(BASE + "/walkthrough/", wait_until="networkidle")
    page.screenshot(path=str(OUT / f"{name}_walkthrough.png"), full_page=True)

    # Escape exit from a room
    page.goto(BASE + "/#board", wait_until="networkidle")
    wait_ready(page, "board")
    page.keyboard.press("Escape")
    wait_ready(page, "atrium")

    # World must stay consumer-facing
    page.goto(BASE + "/", wait_until="networkidle")
    body_text = page.inner_text("body")
    forbidden = ["Gil Marketing", "funnel", "test-don't-guess", "Ads Studio", "$30M+"]
    leaks = [term for term in forbidden if term.lower() in body_text.lower()]

    walk = context.new_page()
    walk.goto(BASE + "/walkthrough/", wait_until="networkidle")
    walk_text = walk.inner_text("body")
    required = [
        "mikewillmadeit.com",
        "Cooking Class",
        "Cash App",
        "eardrummers.com",
        "111 posts",
        "$30M+",
        "$425M+",
        "100+",
        "40M+",
        "$40M+",
        "26.7x",
        "121%",
        "463%",
        "Book a session",
    ]
    walk_fold = walk_text.lower()
    missing = [term for term in required if term.lower() not in walk_fold]

    report[name] = {
        "console_errors": console_errors,
        "page_errors": page_errors,
        "not_found": not_found,
        "black_samples": blacks,
        "world_leaks": leaks,
        "walkthrough_missing": missing,
    }
    context.close()


def main():
    report = {}
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=["--autoplay-policy=no-user-gesture-required"])
        for name, size in VIEWPORTS.items():
            run_viewport(browser, name, size, report)
        browser.close()

    print(json.dumps(report, indent=2))
    failed = False
    for name, data in report.items():
        if data["console_errors"] or data["page_errors"] or data["not_found"] or data["black_samples"] or data["world_leaks"] or data["walkthrough_missing"]:
            failed = True
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
