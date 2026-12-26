#!/usr/bin/env python3
"""
Automated UI/UX verification + Retina screenshot capture + Before/After compositor
for Challenge 01 (`challenges/01-mobile-transcript/next/`).
"""
import functools
import http.server
import os
import socketserver
import threading
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import sync_playwright

NEXT_DIR = Path(__file__).resolve().parent
AFTER_DIR = NEXT_DIR.parent / "after"
SCREENS_DIR = NEXT_DIR / "screens"
COMPARE_DIR = NEXT_DIR / "compare"

SCREENS_DIR.mkdir(exist_ok=True)
COMPARE_DIR.mkdir(exist_ok=True)

SHOTS = [
    # (output_name, state_param, viewport_w, viewport_h, compare_with_after_file_or_None)
    ("01-reader-320.png", "reader", 320, 558, "01-reader-320.png"),
    ("02-reader-375.png", "reader", 375, 844, "02-reader-375.png"),
    ("03-reader-390.png", "reader", 390, 844, "03-reader-390.png"),
    ("04-scrolled.png", "scrolled", 390, 844, "04-scrolled.png"),
    ("05-preview-boundary.png", "preview-boundary", 390, 844, "05-preview-boundary.png"),
    ("06-search.png", "search", 390, 844, "06-search.png"),
    ("07-export-sheet.png", "export", 390, 844, "07-export-sheet.png"),
    ("08-more-menu.png", "more-signed-in", 390, 844, "08-more-menu.png"),
    ("09-reading-settings.png", "settings", 390, 844, "09-reading-settings.png"),
    ("10-text-selection.png", "selection", 390, 844, "10-text-selection.png"),
    ("11-keep-reading-signup.png", "signup", 390, 844, "11-keep-reading-signup.png"),
    ("12-load-failure.png", "load-failure", 390, 844, "12-load-failure.png"),
    ("13-not-on-this-account.png", "not-yours", 390, 844, "13-not-on-this-account.png"),
    ("14-desktop-1280.png", "reader", 1280, 900, "14-desktop-1280.png"),
    # New states requested by Challenge 01
    ("15-four-speakers-320.png", "four-speakers", 320, 558, None),
    ("16-processing-390.png", "processing", 390, 844, None),
    ("17-search-keyboard-390.png", "search-keyboard", 390, 844, None),
    ("18-no-audio-390.png", "no-audio", 390, 844, "03-reader-390.png"),
]


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


def start_server():
    handler = functools.partial(QuietHandler, directory=str(NEXT_DIR))
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    return httpd, port


def make_comparison(before_path: Path, after_path: Path, out_path: Path, label: str):
    img_b = Image.open(before_path).convert("RGB")
    img_a = Image.open(after_path).convert("RGB")

    # Normalize heights to match if minor 1-2px difference
    target_h = max(img_b.height, img_a.height)
    pad = 36
    header_h = 64
    gap = 36
    total_w = pad * 2 + img_b.width + gap + img_a.width
    total_h = header_h + target_h + pad

    canvas = Image.new("RGB", (total_w, total_h), (244, 247, 241))
    draw = ImageDraw.Draw(canvas)

    try:
        font_bold = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 26)
    except OSError:
        font_bold = ImageFont.load_default()

    # Labels
    draw.text((pad, 18), f"Current ({label})", fill=(90, 98, 86), font=font_bold)
    draw.text((pad + img_b.width + gap, 18), f"Next ({label})", fill=(47, 75, 12), font=font_bold)

    # Subtle framing borders
    draw.rectangle(
        [pad - 2, header_h - 2, pad + img_b.width + 1, header_h + img_b.height + 1],
        outline=(205, 214, 198),
        width=2,
    )
    draw.rectangle(
        [pad + img_b.width + gap - 2, header_h - 2, pad + img_b.width + gap + img_a.width + 1, header_h + img_a.height + 1],
        outline=(63, 98, 18),
        width=3,
    )

    canvas.paste(img_b, (pad, header_h))
    canvas.paste(img_a, (pad + img_b.width + gap, header_h))

    # Keep comparison PNG crisp & compact
    if canvas.width > 1800:
        scale = 1800 / canvas.width
        canvas = canvas.resize((int(canvas.width * scale), int(canvas.height * scale)), Image.Resampling.LANCZOS)

    canvas.save(out_path, optimize=True)


def run():
    httpd, port = start_server()
    base_url = f"http://127.0.0.1:{port}/index.html"
    failures = []
    metrics = {}

    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path="/usr/bin/google-chrome", headless=True)
        for filename, state_name, vw, vh, compare_file in SHOTS:
            context = browser.new_context(viewport={"width": vw, "height": vh}, device_scale_factor=2)
            page = context.new_page()
            url = f"{base_url}?state={state_name}&shot=1"
            page.goto(url, wait_until="networkidle")
            page.wait_for_timeout(120)

            # 1) Check horizontal overflow
            overflow = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
            if overflow > 0:
                failures.append(f"{filename}: horizontal overflow of {overflow}px")

            # 2) Specific state assertions
            if state_name == "reader" and vw == 320:
                ratio = page.evaluate("""() => {
                    const hdr = document.getElementById('reader-header').getBoundingClientRect();
                    const dock = document.getElementById('bottom-dock').getBoundingClientRect();
                    const readableH = dock.top - hdr.bottom;
                    return { readableH: Math.round(readableH), pct: Math.round((readableH / window.innerHeight) * 100), headerH: Math.round(hdr.height), dockH: Math.round(dock.height) };
                }""")
                metrics["reader_320"] = ratio
                if ratio["pct"] < 65:
                    failures.append(f"{filename}: readable height too small ({ratio})")

                # Check trailing stray dot in metadata
                meta_text = page.locator("#doc-meta").inner_text().strip()
                if meta_text.endswith("·"):
                    failures.append(f"{filename}: stray trailing dot in metadata: {meta_text!r}")

                # Check zero tab clipping at 320px
                tab_clip = page.evaluate("""() => {
                    const tg = document.querySelector('.tabs-group');
                    return tg ? tg.scrollWidth - tg.clientWidth : 0;
                }""")
                if tab_clip > 1:
                    failures.append(f"{filename}: tabs clipped horizontally by {tab_clip}px at 320px")

                # Check touch targets on visible header buttons
                small_btns = page.evaluate("""() => {
                    return Array.from(document.querySelectorAll('#reader-header button')).filter(b => {
                        const r = b.getBoundingClientRect();
                        return r.width > 0 && r.height > 0 && !b.classList.contains('meta-preview-pill') && (r.width < 40 || r.height < 40);
                    }).map(b => ({id: b.id, w: b.getBoundingClientRect().width, h: b.getBoundingClientRect().height}));
                }""")
                if small_btns:
                    failures.append(f"{filename}: header buttons smaller than 40px: {small_btns}")

            if state_name == "signup":
                forgot_visible = page.locator("#forgot-pw-wrap").is_visible()
                if forgot_visible:
                    failures.append(f"{filename}: 'Forgot password?' should NOT be visible on Sign up tab!")

            if state_name == "not-yours":
                title_txt = page.locator("#doc-title").inner_text()
                if "Loading" in title_txt:
                    failures.append(f"{filename}: stuck Loading... header on not-yours state!")

            if state_name == "search-keyboard":
                dock_hidden = page.evaluate("document.getElementById('bottom-dock').classList.contains('is-keyboard-hidden')")
                if not dock_hidden:
                    failures.append(f"{filename}: bottom dock must hide when keyboard is up!")

            if state_name == "no-audio":
                no_audio_h = page.evaluate("document.getElementById('bottom-dock').getBoundingClientRect().height")
                metrics["no_audio_dock_h"] = round(no_audio_h)
                if no_audio_h > 44:
                    failures.append(f"{filename}: collapsed no-audio strip too tall ({no_audio_h}px)")

            if state_name == "four-speakers":
                chips = page.locator(".speaker-chip").count()
                if chips != 5:  # All + 4 speakers
                    failures.append(f"{filename}: expected 5 speaker chips, got {chips}")

            # Capture 2x screenshot
            shot_path = SCREENS_DIR / filename
            page.screenshot(path=str(shot_path))
            context.close()

            # Build side-by-side comparison if paired with `after/*.png`
            if compare_file and (AFTER_DIR / compare_file).exists():
                make_comparison(AFTER_DIR / compare_file, shot_path, COMPARE_DIR / filename, filename.replace(".png", ""))

        browser.close()
    httpd.shutdown()

    print("METRICS:", metrics)
    if failures:
        print("FAILURES:")
        for f in failures:
            print(" -", f)
        raise SystemExit(1)
    print(f"ALL {len(SHOTS)} STATES PASSED & CAPTURED cleanly!")


if __name__ == "__main__":
    run()
