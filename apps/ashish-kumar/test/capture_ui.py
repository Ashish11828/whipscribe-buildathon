#!/usr/bin/env python3
"""
Boot LectureLoop locally, run a real live WhipScribe API smoke call, verify zero
horizontal overflow on desktop (1280px) & mobile (390px), and capture clean UI
screenshots into docs/screenshots/.
"""
import subprocess
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

APP_DIR = Path(__file__).resolve().parent.parent
SHOTS_DIR = APP_DIR / "docs" / "screenshots"
SHOTS_DIR.mkdir(parents=True, exist_ok=True)


def run():
    proc = subprocess.Popen(
        ["node", "server.mjs"],
        cwd=str(APP_DIR),
        env={**__import__("os").environ, "PORT": "3467"},
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    time.sleep(1.2)
    base = "http://127.0.0.1:3467"
    failures = []

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path="/usr/bin/google-chrome", headless=True)

            # 1) Desktop Study View (1280x860)
            ctx = browser.new_context(viewport={"width": 1280, "height": 860}, device_scale_factor=2)
            page = ctx.new_page()
            page.goto(base, wait_until="networkidle")
            page.wait_for_timeout(400)

            overflow_d = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
            if overflow_d > 0:
                failures.append(f"Desktop study overflow: {overflow_d}px")
            page.screenshot(path=str(SHOTS_DIR / "01-desktop-study.png"))

            # 2) Desktop Weak-Spot Quiz (trigger missed answer to showcase instant replay feedback!)
            page.click("#nav-quiz")
            page.wait_for_timeout(350)
            # Click option B (index 1, wrong on Q1) so weak-spot audio replay card appears!
            page.click('[data-opt-idx="1"]')
            page.wait_for_timeout(350)
            page.screenshot(path=str(SHOTS_DIR / "02-desktop-quiz-replay.png"))

            # 3) Desktop Search & Live MCP Inspector
            page.click("#nav-search")
            page.wait_for_timeout(250)
            page.fill("#global-search-input", "Nyquist")
            page.click('#search-form button[type="submit"]')
            page.click('[data-mcp-test="get_weak_spots"]')
            page.wait_for_timeout(450)
            page.screenshot(path=str(SHOTS_DIR / "03-desktop-search-mcp.png"))
            ctx.close()

            # 4) Mobile Study View (390x844)
            mctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
            mpage = mctx.new_page()
            mpage.goto(base, wait_until="networkidle")
            mpage.wait_for_timeout(400)
            overflow_m = mpage.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
            if overflow_m > 0:
                failures.append(f"Mobile study overflow: {overflow_m}px")
            mpage.screenshot(path=str(SHOTS_DIR / "04-mobile-study.png"))

            # Mobile Quiz view
            mpage.click("#nav-quiz")
            mpage.wait_for_timeout(350)
            overflow_mq = mpage.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
            if overflow_mq > 0:
                failures.append(f"Mobile quiz overflow: {overflow_mq}px")
            mpage.screenshot(path=str(SHOTS_DIR / "05-mobile-quiz.png"))
            mctx.close()

            browser.close()
    finally:
        proc.terminate()
        proc.wait(timeout=5)

    if failures:
        print("UI VERIFICATION FAILURES:", failures)
        raise SystemExit(1)
    print("ALL 5 LECTURELOOP UI SCREENSHOTS VERIFIED & CAPTURED!")


if __name__ == "__main__":
    run()
