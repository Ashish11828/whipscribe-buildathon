# LectureLoop — Recorded Lectures to Weak-Spot Mastery

**WhipScribe Buildathon · Track 4 (Invent a Workflow)**
Built by **Ashish Kumar** ([GitHub](https://github.com/Ashish11828) · [LinkedIn](https://www.linkedin.com/in/ashish-kumar-76603216b))

Turn a week of recorded STEM lectures into **timestamped Concept Cards**, a **weak-spot-weighted weekly quiz** where every missed question replays the **exact second** your professor explained it, 1-click **Anki `.tsv` / Obsidian `.md`** exports, and a **Streamable HTTP MCP server** (`/api/mcp`) for Claude and Cursor — built on the real WhipScribe Public API v1.

> **Zero-install run:** Node.js 20+ only, zero external npm packages required, and works live out of the box using WhipScribe's `X-Claim-Token` free preview (or unlocks full-length recordings + credits when `WHIPSCRIBE_API_KEY` is set in `.env`).

---

## 1. The Problem (One Page)

### Who this is for
A **GATE Robotics & Automation / IIT STEM graduate student** revising from **6 to 10 hours of recorded lectures and YouTube playlists every week** (NPTEL courses, university lecture captures, and problem-solving recordings) while preparing for timed computer-based exams.

### What they do today
1. Save 6–8 links to 60–90 minute lectures in browser tabs or a local folder.
2. Watch once at `1.75×`, scribbling passive bullet notes they rarely revisit.
3. Take a Sunday mock exam, miss a question on *Jacobian singularities* or *Nyquist right-half-plane poles*, and know "the professor derived this edge case somewhere in Week 4."
4. Spend **15–25 minutes scrubbing blindly** across two 90-minute videos trying to relocate a 25-second derivation — or give up and memorize a formula without hearing the intuition again.

### What it costs them
- **3–5 hours/week** burned re-finding explanations inside long recordings.
- **Illusion of competence:** rereading static notes feels productive, but fails under exam pressure.
- **Silent mark leakage:** the same 4–6 conceptual weak spots recur across weekly mocks (easily 8–15 marks on GATE) because nothing links a missed question back to the exact second the concept was taught.

### Why recordings are the way in
The highest-signal explanation already exists in the professor's voice — tone, edge-case warnings (*"Students always forget P…"*), and derivation steps. If WhipScribe turns each lecture into a timestamped transcript + insights + short-lived audio stream, **every missed quiz question becomes a 20-second targeted replay** instead of a 20-minute scrub.

---

## 2. The Workflow

```mermaid
flowchart LR
    A["Student drops lecture file<br/>or pastes YouTube / audio URL"] --> B["WhipScribe API v1<br/>POST /transcribe or /transcribe/url<br/>(direct /uploads/init if >15 MB)"]
    B --> C["Resumable Polling<br/>GET /jobs/{id} (ETag 304)<br/>handles locked / no_speech / errors"]
    C --> D["Transcript + Insights + Audio<br/>/result?format=json · /insights · /audio/url"]
    D --> E["Grounded Study Engine<br/>snaps every quote to real segments[]"]
    E --> F["Concept Cards &<br/>Weak-Spot Weekly Quiz"]
    F -->|Miss a question| G["1-Tap Audio Replay<br/>jumps straight to exact second"]
    E --> H["Exports & MCP<br/>Anki .tsv · Markdown .md · POST /api/mcp"]
```

| Step | What the student does | What WhipScribe API / MCP does | What the student sees | Steps removed from their day |
|---|---|---|---|---|
| **1. Ingest** | Pastes a lecture URL or drops an audio/video file | `POST /v1/transcribe/url`, `/v1/transcribe`, or `/v1/uploads/init` → PUT → `commit` (>15 MB) with SHA-256 `Idempotency-Key` | Queued progress bar persisted on disk (survives tab close) | Manual downloading, splitting, or re-uploading after disconnects |
| **2. Transcribe** | Leaves tab open or comes back later | `GET /v1/jobs/{id}` with `If-None-Match` ETag polling; surfaces `locked`, `speech_detected: false`, and `error_help` honestly | Live progress → automatic card generation | Sitting through 90 min of video just to index topics |
| **3. Ground** | Nothing (automatic) | `GET /v1/jobs/{id}/result?format=json`, `/insights`, and `/audio/url` (`direct` or `signed` storage normalized) | Timestamped Concept Cards ordered weakest-first | Writing passive summary notes and losing timestamps |
| **4. Weekly Drill** | Answers 1 question at a time | Mastery weight $w = \frac{1}{\text{mastery} + 0.25} + 0.6 \cdot \mathbb{I}[\text{streak}=0]$ pushes missed topics to the top | Instant explanation + verbatim quote + **`▶ Replay at MM:SS`** | 20 minutes of blind scrubbing to find why an answer was wrong |
| **5. Export / Ask** | Downloads `.tsv` / `.md` or asks Claude/Cursor | Built-in Streamable HTTP MCP (`/api/mcp`: `list_lectures`, `search_lecture_quotes`, `get_weak_spots`, `export_anki_tsv`) alongside `https://whipscribe.com/mcp` | Cards ready in Anki/Obsidian or cited answers inside Claude | Copy-pasting transcripts across apps |

---

## 3. Screenshots (Desktop & Mobile)

| Desktop Study Cards (Weakest First) | Weak-Spot Quiz with Instant Audio Replay |
|---|---|
| ![Desktop study view](docs/screenshots/01-desktop-study.png) | ![Quiz instant replay](docs/screenshots/02-desktop-quiz-replay.png) |

| Cross-Lecture Search & Built-in MCP Tester | Mobile Study & Quiz (390 px) |
|---|---|
| ![Search and MCP](docs/screenshots/03-desktop-search-mcp.png) | ![Mobile study view](docs/screenshots/04-mobile-study.png) |

---

## 4. How to Run Locally (Clean Machine, 2 Commands)

Requires **Node.js 20+** (zero third-party npm installs required):

```bash
cd apps/ashish-kumar
cp .env.example .env    # optional: add WHIPSCRIBE_API_KEY (works in live Free Preview mode even without a key!)
npm start               # opens http://127.0.0.1:3456 and MCP at http://127.0.0.1:3456/api/mcp
```

### Run automated tests
```bash
npm test                # 7 unit tests (WhipScribe client, mastery math, segment grounding, Anki/MD export, MCP RPC)
npm run smoke:live      # real end-to-end test against live https://whipscribe.com/api/v1
```

### Connect to Claude Code / Cursor (Streamable HTTP MCP)
```json
{
  "mcpServers": {
    "whipscribe": {
      "url": "https://whipscribe.com/mcp"
    },
    "lectureloop": {
      "url": "http://127.0.0.1:3456/api/mcp"
    }
  }
}
```

---

## 5. Real API Learnings & Decisions (Building with AI, Honestly)

Before writing UI code, we sent real requests to `https://whipscribe.com/api/v1` and inspected the OpenAPI 3.0.3 schema (`whipscribe.com/openapi.json`). Four real production behaviors shaped our code directly:

1. **`segments[i].words` can be `null` even when `word_timestamps: true` is sent.** On short clips, WhipScribe returns segment-level `start` / `end` with `"words": null`. We handle `words` defensively and anchor all concept citations strictly to segment-level `start` / `end` verified by `groundToRealSegment()`.
2. **`X-Claim-Token` enables real zero-friction live testing.** Unauthenticated `POST /v1/transcribe/url` returns `202` with a `claim_token` that works on `/jobs/{id}`, `/result?format=json`, `/insights`, and `/audio/url`. Supporting both `X-API-Key` and `X-Claim-Token` means any reviewer can verify real WhipScribe API calls in 1 click without first provisioning secrets.
3. **`/audio/url` has two documented storage modes (`direct` and `signed`).** `resolvePlaybackUrl()` checks `storage === "signed"` and prefixes relative `/v1/jobs/...` paths with the API base origin while using `direct` S3/object URLs directly, and refreshes expired links transparently before playback.
4. **What we deliberately dropped or rewrote:**
   - **Removed dashboard metrics bloat:** An early layout sketch had KPI counters, streak charts, and settings tabs. Following `AGENTS.md`, we cut everything down to 3 focused modes (`Study Cards`, `Weak-Spot Quiz`, `Search & MCP`) with the ingest box always one glance away.
   - **Added strict segment snapping (`groundToRealSegment`):** LLMs occasionally drift 5–20 seconds off the real timestamp when summarizing long transcripts. Every generated card's `start_sec` and `quote` are snapped back onto the highest token-overlap real WhipScribe segment so the audio button never lands on the wrong sentence.
   - **Zero external npm dependencies:** Rewrote the HTTP server, `.env` loader, multipart upload (`FormData`/`Blob`), and test runner on native Node 20+ APIs so `npm start` and `npm test` work offline on any clean machine with zero install friction.

---

## 6. What Works, and What Does Not Yet

### Works end to end today
- Live WhipScribe URL ingestion (`POST /v1/transcribe/url`) and local file upload (`POST /v1/transcribe` + automatic direct-upload ticket flow `POST /v1/uploads/init` → PUT → `commit` for files > 15 MB).
- Resumable disk-backed job polling (`data/store.json`) with `If-None-Match` ETag support and graceful handling of `locked`, `speech_detected: false`, `429 Retry-After`, `error_code`, and `error_help`.
- Grounded Concept Cards + Weak-Spot-Weighted Quiz with instant audio replay at the exact second.
- Cross-lecture full-text quote search, Anki `.tsv` export, Obsidian Markdown `.md` export, and Streamable HTTP MCP server (`/api/mcp`).
- Verified responsive at `1280 × 860` desktop and `390 × 844` mobile (`0 px` overflow).

### Honest gaps (not built yet)
- **Full-length (>preview) lectures require an API key** in `.env`; without one, WhipScribe returns the free preview opening (handled honestly with an unlock banner).
- **YouTube playlist batch import** (ingesting 12 videos from one playlist URL in one shot) is not implemented yet — single lecture URLs work today.
- **2-minute walkthrough video & external student feedback session:** Prototype is live and tested end to end; recording the 2-minute screencast with a personal lecture + capturing feedback from a fellow IIT/GATE student are next before finalizing Track 4.

---

## 7. The 1-Year Vision

If LectureLoop proves out for GATE / engineering graduate students, the same core primitive — **"active recall wired directly to the exact second of spoken explanation"** — expands naturally to:

1. **Who else it serves:** Medical students revising 12+ hours/week of recorded clinical lectures (USMLE / NEET PG), law students drilling case-law seminars, and technical teams onboarding onto recorded architecture walkthroughs.
2. **What it would need from WhipScribe:**
   - **Signed webhooks** (`job.completed`, `job.failed`) so 2-hour playlist batches don't rely on client/server polling loops.
   - **Native WhipScribe folder/collection tags on `/v1/transcribe`** so a course (`"GATE-RA-Control-Systems"`) stays organized identically in WhipScribe Library, WhipScribe MCP, and LectureLoop.
   - **Chapter/slide-change timestamps** in `/insights` for long lectures.
3. **What we would build next:**
   - True FSRS spaced-repetition scheduling synced to a student's exam countdown date.
   - One-click Chrome/mobile share-sheet ingestion (*"Send NPTEL lecture to LectureLoop"*).
   - Direct AnkiConnect sync + Notion/Obsidian vault watcher so cards appear inside the student's existing study tool automatically every Sunday night before weekly revision.
