# Challenge 01 — Mobile Transcript Reader (Next Pass)

A subtractive redesign of WhipScribe's mobile transcript reader built as a zero-dependency interactive HTML/CSS/JS prototype (`index.html`). Open it directly on a phone or desktop browser, tap any line to play and seek synthesized audio, test search, filter speakers, resize text live, or use the **States** switcher to jump across all 18 states.

> **Core thesis:** The previous pass kept too much chrome fighting a 320 px screen. On an iPhone SE (`320 × 558`), fixed top bars, a persistent green upsell banner, and a 110 px audio player (showing `Audio unavailable`) left less than half the screen for reading. This pass **removes more than it adds** — reclaiming **72% of the 320 px viewport** for the transcript while fixing six real bugs across the existing states.

---

## How to Try It

```bash
# From the repo root — works with any static file server (no build step)
python3 -m http.server 8080 -d challenges/01-mobile-transcript/next
# Open http://localhost:8080 on your laptop or phone
```

To re-run the automated Playwright layout/accessibility checks and regenerate all side-by-side comparisons:

```bash
python3 challenges/01-mobile-transcript/next/capture_and_verify.py
```

---

## What Changed — and What We Deliberately Removed

### Removed
1. **Persistent sticky "Keep reading" banner above the player** — It burned ~64 px from second zero before the reader had read two lines, truncated awkwardly (`"first 48%)...."`), and duplicated the inline preview boundary card at 48%. Replaced with a tappable **`48% preview`** pill in the header metadata plus one clear inline unlock card at the actual 48% cutoff.
2. **Dead 110 px audio player when audio is unavailable** — Rendering a scrubber, `00:00 / 00:00`, `-5s/+5s`, a prominent green Play button, and `1×` above a red `Audio unavailable` warning misleads users and wastes 70+ px. When audio is unavailable (`410`), it collapses to a quiet **39 px single-line notice** (`Audio unavailable · Transcript only`).
3. **5 of the 9 flat items in the More (`⋯`) menu** — Cut from 9 ungrouped rows to **4 icon-led rows** (or 3 when signed out):
   - Removed `Home` (redundant with top-left `←` Back).
   - Removed `Timestamps: shown` (exact duplicate of the first toggle inside Reading settings).
   - Moved `Copy transcript` to the top of the **Share & download** sheet (1 tap from the primary download icon).
   - Moved `Quiz me on this recording` into the **Summary** tab where study & recall naturally live.
   - Hid owner-only `Rename` and `Delete` when signed out, renamed `Delete recording` to `Move to Trash` (matching actual recoverable Trash behavior), separated it behind a divider, and added a 2-tap confirm.
4. **Full-justified text with hyphenation on mobile** (`text-align: justify` + `be-cause`, `seg-ment`) — Left-aligned prose eliminates whitespace rivers at 320 px and improves readability.
5. **Floating search match card disconnected from scroll position** — In `after/06-search.png`, searching `"onboarding"` showed a floating card for `0:26` while leaving the transcript stuck at `0:00`. Search now replaces the tab row cleanly (zero added header height) and jumps the transcript directly to the active highlighted match.
6. **Six concrete UI bugs fixed directly:**
   - **Sign-up modal (`11`)**: Removed the stray **`Forgot password?`** link from the Sign-up tab (shown only on Sign-in), replaced jarring purple links with WhipScribe forest-olive links, added a password `Show/Hide` toggle, and anchored the headline to the file being unlocked (`Keep reading long.m4a`).
   - **Wrong account (`13`)**: Fixed the permanently stuck **`Loading...`** header (now shows `Private recording`), replaced the unstyled browser-blue `Sign in` link with primary/secondary buttons (`Switch account` + `Go to my library`), and hid unusable transcript tabs.
   - **Load failure (`12`)**: Replaced raw `HTTP 503` primary copy with plain-English reassurance (*"Your recording is safe"*), tucked `HTTP 503` into a quiet technical caption, removed the stray header dot, and hid unusable tabs/search/download tools.
   - **Header metadata (`01–03`)**: Fixed the stray trailing middle dot (`1m 44s · EN ·`).
   - **Reading settings (`09`)**: Added the missing **Show speaker names** toggle alongside timestamps, and replaced the 2-tap native `<select>` for text size with 1-tap `Small / Default / Large` segmented buttons that resize live behind the compact sheet.
   - **Desktop (`14`)**: Fixed stale `QUEUED` sidebar badges on completed files, removed the `≈ $0.01 est.` billing leak from the header, and replaced the massive top green wall (pushing line 1 halfway down the page) with a slim top strip + inline 48% boundary card.

### Deliberately Kept
- **Three primary tabs (`Transcript`, `Summary`, `AI Chat`)** — Clean, predictable mental model across phone and desktop; kept intact and verified to fit with **0 px clipping at 320 px**.
- **Top-left `←` back + top-right `⋯` overflow** — Matches standard mobile navigation muscle memory.
- **Tap-a-line to seek playback** — Fast, zero extra icons cluttering every line.
- **WhipScribe's calm paper-and-olive visual identity** — Warm white reading surface, forest-olive primary controls (`#3f6212`), high-contrast lime CTA (`#a3e635` with `#162904` ink, >10:1 contrast).

---

## Answers to the 8 Challenge Questions

1. **What is the one thing a person on a phone came here to do, and how many taps away is it?**
   Read (or find) a specific line and verify it by ear. It is now **0 taps** on arrival (72% of a 320 px screen is immediately readable prose), **1 tap** on any line to hear it, and **1 tap** to open inline Search or Share/Copy.
2. **The "Keep reading" bar and the player at the bottom — right trade, and what happens with the keyboard up?**
   Stacking both at the bottom was the worst trade on small screens (~174 px lost). Moving the preview CTA inline at the 48% boundary and tightening the active player into a single 58 px hairline-scrubber dock reclaims ~116 px immediately. When the virtual keyboard opens during Search, **the bottom audio dock automatically collapses out of the way** (`17-search-keyboard-390.png`) so matches stay visible above the keyboard.
3. **The More menu has nine items — which belong there, on screen, or nowhere on a phone?**
   Only 4 items belong in `⋯` for an owner (`Reading view`, `Rename recording`, `File details`, divider → `Move to Trash`). `Home` is redundant with `←`, `Timestamps` duplicates `Reading view`, `Copy` belongs inside Share & Download, and `Quiz me` belongs inside Summary.
4. **Search, download, settings: three ways to open a panel — should they feel like one?**
   Download, More, and Reading view now share **one unified bottom-sheet system** (consistent backdrop scrim, drag handle, title + accessible `×` close button, Escape & tap-outside dismiss). Search stays an **inline bar replacing the tab row** because you need to see the transcript live as you type, not covered by a modal sheet.
5. **What does the reader look like while still processing?**
   Designed in `16-processing-390.png`: clear 3-stage progress (`Uploaded ✓ → Transcribing speech & timestamps (64%) → Summary & key quotes`), honest time remaining, explicit reassurance (*"You can leave this page or lock your phone — we'll save long.m4a to your library"*), and disabled Search/Export controls.
6. **Four speakers at 320 px:**
   Designed in `15-four-speakers-320.png`: instead of a wide left gutter that crushes text on 320 px screens, each turn puts a color-coded avatar dot + speaker name + role on the left and the timestamp on the right **above** the paragraph, giving the spoken text the full width of the phone — plus a 1-tap speaker filter chip bar (`All (4) · Priya · Arjun · Maya · Dev`).
7. **Text selection on a phone — what should happen after selecting a line?**
   A floating dark pill directly below the selection (current `after/10`) hides the very next line and collides with iOS/Android native copy menus. Replacing the bottom dock with a **thumb-reachable bottom selection bar** (`Copy quote` with timestamp, `Play 0:09`, `Ask AI`, `×`) keeps the entire transcript readable and avoids OS callout collisions.
8. **Desktop (`1280 px`) — should it stay unchanged?**
   No. Desktop had stale `QUEUED` sidebar statuses, a billing estimate (`≈ $0.01 est.`) in the document header, a giant green upsell wall pushing `0:00` halfway down the screen, and mismatched CTA copy (`Download with email` vs mobile's `Keep reading →`). Fixing those brings desktop and mobile into one coherent product.

---

## Side-by-Side Before / After Comparisons

### Reader at 320 px (iPhone SE) & No-Audio Collapsed State
| 320 px Reader (+27% more readable screen) | No Audio (110 px dead player → 39 px notice) |
|---|---|
| ![Reader 320 compare](compare/01-reader-320.png) | ![No audio compare](compare/18-no-audio-390.png) |

### Search, Export Sheet, More Menu & Reading View
| Inline Search (jumps directly to match) | Unified Share & Download Sheet |
|---|---|
| ![Search compare](compare/06-search.png) | ![Export compare](compare/07-export-sheet.png) |

| More Menu (9 flat rows → 4 grouped rows) | Reading View (+ missing Speakers toggle) |
|---|---|
| ![More compare](compare/08-more-menu.png) | ![Settings compare](compare/09-reading-settings.png) |

### Selection, Auth Modal, Error States & Desktop
| Bottom-Docked Text Selection Bar | Sign-up Modal (removed Forgot Password bug) |
|---|---|
| ![Selection compare](compare/10-text-selection.png) | ![Signup compare](compare/11-keep-reading-signup.png) |

| Load Failure (plain English copy) | Wrong Account (fixed stuck Loading… header) |
|---|---|
| ![Failure compare](compare/12-load-failure.png) | ![Wrong account compare](compare/13-not-on-this-account.png) |

### Desktop at 1280 px
![Desktop 1280 compare](compare/14-desktop-1280.png)

### New States Added (Missing in Current Design)
| 4-Speaker Meeting at 320 px | Processing State (Live Stages) | Search with Keyboard Up |
|---|---|---|
| ![4 speakers at 320](screens/15-four-speakers-320.png) | ![Processing state](screens/16-processing-390.png) | ![Search with keyboard](screens/17-search-keyboard-390.png) |

---

## Decisions Made While Building

- **Caught and fixed a 320 px tab clip via visual inspection:** The first render clipped `AI Chat` by ~10 px on `320 × 558`. Tightening tab padding below `360 px` and adding an automated Playwright assertion (`tabsGroup.scrollWidth <= tabsGroup.clientWidth`) guarantees zero tab overflow at 320 px.
- **Made the bottom dock solid white instead of translucent blur:** Visual inspection of the first capture showed faint transcript text ghosting behind the 96% opacity dock; switching to crisp opaque `#ffffff` made the reading edge sharper.
- **Kept zero binary audio bloat:** Rather than checking in a multi-megabyte `.wav`, `app.js` synthesizes a small PCM WAV `Blob` in memory so real HTML5 `<audio>` seeking, speed cycling (`0.8×–2×`), and active-segment sync work out of the box offline.
