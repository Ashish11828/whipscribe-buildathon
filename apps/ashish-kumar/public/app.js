/* LectureLoop Frontend Controller — Zero Dependencies */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);

  const state = {
    view: "study", // study | quiz | search
    lectures: [],
    selectedLectureId: null,
    statusInfo: null,
    quizQueue: [],
    quizIndex: 0,
    quizAnswered: null, // { chosenIndex, correct, card }
    pollTimer: null
  };

  let toastTimer = null;
  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
  }

  function esc(str) {
    return String(str ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function fmtTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, "0")}`;
  }

  /* Synthesized fallback audio ONLY for the built-in sample lecture when no live WhipScribe audio exists */
  let sampleBlobUrl = null;
  function getSampleAudioUrl() {
    if (sampleBlobUrl) return sampleBlobUrl;
    const sr = 8000;
    const dur = 165;
    const total = sr * dur;
    const buf = new ArrayBuffer(44 + total);
    const v = new DataView(buf);
    const ws = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    ws(0, "RIFF"); v.setUint32(4, 36 + total, true); ws(8, "WAVE");
    ws(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
    ws(36, "data"); v.setUint32(40, total, true);
    const tones = [210, 235, 195, 250];
    for (let i = 0; i < total; i++) {
      const t = i / sr;
      const env = Math.max(0, Math.sin(2 * Math.PI * 3.1 * t));
      const f = tones[Math.floor(t / 14) % tones.length];
      v.setUint8(44 + i, 128 + Math.round(Math.sin(2 * Math.PI * f * t) * env * 14));
    }
    sampleBlobUrl = URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
    return sampleBlobUrl;
  }

  async function playAtTimestamp(lectureId, startSec, labelText) {
    const lec = state.lectures.find((l) => l.id === lectureId);
    if (!lec) return;

    const dock = $("audio-dock");
    const audio = $("evidence-audio");
    $("dock-title").textContent = lec.title;
    $("dock-sub").textContent = `Playing from ${fmtTime(startSec)} · ${labelText || "Exact audio evidence"}`;
    dock.hidden = false;

    let srcUrl = null;
    if (lec.is_sample) {
      srcUrl = getSampleAudioUrl();
    } else {
      try {
        const res = await fetch(`/api/lectures/${encodeURIComponent(lec.id)}/audio`);
        const data = await res.json();
        srcUrl = data.url || null;
      } catch (_) {}
    }

    if (!srcUrl) {
      $("dock-sub").textContent = `Audio unavailable for ${fmtTime(startSec)} (expired or text-only)`;
      showToast("Original audio link unavailable for this recording");
      return;
    }

    if (audio.src !== srcUrl) {
      audio.src = srcUrl;
    }

    const jumpAndPlay = () => {
      try { audio.currentTime = Math.max(0, Number(startSec) || 0); } catch (_) {}
      audio.play().catch(() => {});
    };

    if (audio.readyState >= 1) {
      jumpAndPlay();
    } else {
      audio.addEventListener("loadedmetadata", jumpAndPlay, { once: true });
      audio.load();
    }
  }

  /* ---------- API Fetchers ---------- */
  async function fetchStatus() {
    try {
      const res = await fetch("/api/status");
      state.statusInfo = await res.json();
      const pill = $("api-status-pill");
      if (state.statusInfo.api_key_configured) {
        const hrs = state.statusInfo.credits?.payg_hours_remaining;
        pill.textContent = hrs !== undefined
          ? `WhipScribe Key Active · ${Number(hrs).toFixed(1)}h left`
          : "WhipScribe API Key Active";
      } else {
        pill.textContent = "Live WhipScribe Free Preview (Claim Token)";
      }
    } catch {
      $("api-status-pill").textContent = "Server Offline";
    }
  }

  async function fetchLectures() {
    const res = await fetch("/api/lectures");
    const data = await res.json();
    state.lectures = data.lectures || [];

    if (!state.selectedLectureId && state.lectures.length > 0) {
      state.selectedLectureId = state.lectures[0].id;
    } else if (state.selectedLectureId && !state.lectures.some((l) => l.id === state.selectedLectureId)) {
      state.selectedLectureId = state.lectures[0]?.id || null;
    }

    // Update weak-spot badge count (concepts with mastery < 70% or untested)
    let weakCount = 0;
    for (const lec of state.lectures) {
      if (lec.status !== "ready") continue;
      for (const c of lec.cards || []) {
        if (!c.attempts || (c.correct / c.attempts) < 0.7) weakCount += 1;
      }
    }
    $("weak-count-badge").textContent = String(weakCount);

    renderVault();
    if (state.view === "study") renderStudyView();

    // Keep polling automatically while any job is in flight
    const hasInFlight = state.lectures.some((l) => ["queued", "processing", "synthesizing"].includes(l.status));
    clearTimeout(state.pollTimer);
    if (hasInFlight) {
      state.pollTimer = setTimeout(fetchLectures, 2500);
    }
  }

  async function loadQuizQueue() {
    const res = await fetch("/api/quiz?limit=12");
    const data = await res.json();
    state.quizQueue = data.questions || [];
    state.quizIndex = 0;
    state.quizAnswered = null;
    renderQuizView();
  }

  /* ---------- Renderers ---------- */
  function renderVault() {
    const container = $("lecture-list");
    if (!state.lectures.length) {
      container.innerHTML = `<div class="banner banner-info">No lectures yet. Paste a YouTube/audio link or drop a recording above to build your first timestamped study pack.</div>`;
      return;
    }

    container.innerHTML = state.lectures
      .map((lec) => {
        const selected = lec.id === state.selectedLectureId;
        let badge = `<span class="tag tag-live">Live API</span>`;
        if (lec.is_sample) badge = `<span class="tag tag-sample">Sample</span>`;
        if (["queued", "processing", "synthesizing"].includes(lec.status)) {
          badge = `<span class="tag tag-proc">${esc(lec.status)} ${lec.progress || 0}%</span>`;
        } else if (lec.status === "failed") {
          badge = `<span class="tag tag-err">Failed</span>`;
        } else if (lec.status === "no_speech") {
          badge = `<span class="tag tag-proc">No speech</span>`;
        }
        const cardsInfo = lec.status === "ready" ? `${(lec.cards || []).length} cards · ${fmtTime(lec.duration_sec)}` : lec.source_label || "";
        return `
          <button type="button" class="lecture-item${selected ? " is-selected" : ""}" data-select-lec="${esc(lec.id)}">
            <span class="lecture-item-title">${esc(lec.title)}</span>
            <span class="lecture-item-meta">${badge}<span>${esc(cardsInfo)}</span></span>
          </button>
        `;
      })
      .join("");

    container.querySelectorAll("[data-select-lec]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.selectedLectureId = btn.dataset.selectLec;
        switchView("study");
      });
    });
  }

  function renderStudyView() {
    const root = $("view-study");
    const lec = state.lectures.find((l) => l.id === state.selectedLectureId);

    if (!lec) {
      root.innerHTML = `
        <h1 class="page-title">Turn a 90-minute lecture into 10 minutes of active recall</h1>
        <p class="page-lead">Drop a lecture recording or paste a public lecture link on the left. WhipScribe transcribes it with timestamps, and LectureLoop turns every concept into a weak-spot quiz card wired straight to the exact second your professor explained it.</p>
      `;
      return;
    }

    // Processing / Queued / Synthesizing state
    if (["queued", "processing", "synthesizing"].includes(lec.status)) {
      const stepLabel =
        lec.status === "queued"
          ? "Queued on WhipScribe servers…"
          : lec.status === "processing"
            ? `Transcribing audio & timestamps (${lec.progress || 25}%)…`
            : "Extracting timestamped Concept Cards & Weak-Spot Quiz…";
      root.innerHTML = `
        <div class="lecture-header">
          <div>
            <h1 class="page-title">${esc(lec.title)}</h1>
            <div class="lecture-item-meta"><span class="tag tag-proc">${esc(lec.status)}</span><span>Job ID: <code>${esc(lec.job_id || "pending")}</code></span></div>
          </div>
        </div>
        <div class="banner banner-info">
          <strong>${esc(stepLabel)}</strong>
          <div class="progress-bar"><div class="progress-fill" style="width:${Math.max(12, lec.progress || 15)}%;"></div></div>
          <span>This job is saved on disk — you can close the tab and come back anytime.</span>
        </div>
      `;
      return;
    }

    // Error state (surfaces WhipScribe's error_code, error_help, retryable)
    if (lec.status === "failed") {
      const helpLinks = (lec.error_help || [])
        .map((h) => `<a href="${esc(h.url)}" target="_blank" rel="noopener" style="color:inherit;font-weight:700;">${esc(h.label)}</a>`)
        .join(" · ");
      root.innerHTML = `
        <div class="lecture-header">
          <div>
            <h1 class="page-title">${esc(lec.title)}</h1>
            <span class="tag tag-err">${esc(lec.error_code || "FAILED")}</span>
          </div>
          <button type="button" class="btn-ghost-danger" id="delete-lec-btn">Remove</button>
        </div>
        <div class="banner banner-danger" role="alert">
          <strong>Transcription failed (no WhipScribe credits were charged)</strong>
          <span>${esc(lec.error || "WhipScribe could not process this link or file.")}</span>
          ${helpLinks ? `<span>Helpful guide: ${helpLinks}</span>` : ""}
        </div>
      `;
      wireDeleteBtn(lec.id);
      return;
    }

    // No-speech state (music / silence -> honest zero-charge notice)
    if (lec.status === "no_speech") {
      root.innerHTML = `
        <div class="lecture-header">
          <h1 class="page-title">${esc(lec.title)}</h1>
          <button type="button" class="btn-ghost-danger" id="delete-lec-btn">Remove</button>
        </div>
        <div class="banner banner-warn">
          <strong>No speech detected in this recording</strong>
          <span>${esc(lec.summary)}</span>
        </div>
      `;
      wireDeleteBtn(lec.id);
      return;
    }

    // Ready state: Summary + Concept Cards ranked weakest-first + Exports + Transcript
    const sortedCards = [...(lec.cards || [])].sort((a, b) => (b.weak_weight || 0) - (a.weak_weight || 0));
    const previewBanner =
      lec.locked || (lec.preview && lec.preview.complete === false)
        ? `<div class="banner banner-warn" style="margin-bottom:14px;">
            <strong>Free preview transcript (${Math.round(((lec.preview?.seconds || 0) / Math.max(1, lec.preview?.total_seconds || lec.duration_sec || 1)) * 100)}%)</strong>
            <span>Add a WhipScribe API key in <code>.env</code>${lec.unlock_url ? ` or <a href="${esc(lec.unlock_url)}" target="_blank" rel="noopener" style="color:inherit;font-weight:700;">unlock this recording</a>` : ""} to generate cards for the full lecture.</span>
          </div>`
        : "";

    root.innerHTML = `
      <div class="lecture-header">
        <div>
          <h1 class="page-title">${esc(lec.title)}</h1>
          <div class="lecture-item-meta">
            <span class="tag ${lec.is_sample ? "tag-sample" : "tag-live"}">${lec.is_sample ? "Built-in Sample" : "Live WhipScribe API"}</span>
            <span>${fmtTime(lec.duration_sec)}</span>
            <span>&middot;</span>
            <span>${esc((lec.language || "en").toUpperCase())}</span>
            <span>&middot;</span>
            <span>${sortedCards.length} concept cards</span>
            ${lec.job_id ? `<span>&middot; Job <code>${esc(lec.job_id.slice(0, 8))}</code></span>` : ""}
          </div>
        </div>
        <div class="row-actions">
          <a class="btn-secondary" href="/api/export/anki?lectureId=${encodeURIComponent(lec.id)}">Export Anki .tsv</a>
          <a class="btn-secondary" href="/api/export/markdown/${encodeURIComponent(lec.id)}">Notes .md</a>
          <button type="button" class="btn-primary" id="drill-this-btn">Quiz Weak Spots</button>
          <button type="button" class="btn-ghost-danger" id="delete-lec-btn">Delete</button>
        </div>
      </div>

      ${previewBanner}

      <div class="summary-box">
        <div class="section-label" style="margin-bottom:5px;">Lecture Summary</div>
        ${esc(lec.summary || "No summary available.")}
      </div>

      <h2 class="section-label">Concept Cards (Ordered Weakest First)</h2>
      <div class="card-list">
        ${sortedCards
          .map((c) => {
            const masteryTag = !c.attempts
              ? `<span class="tag tag-sample">Untested</span>`
              : c.mastery_pct < 70
                ? `<span class="tag tag-weak">Weak spot · ${c.mastery_pct}% (${c.correct}/${c.attempts})</span>`
                : `<span class="tag tag-ok">Mastered · ${c.mastery_pct}% (${c.correct}/${c.attempts})</span>`;
            return `
              <article class="concept-card">
                <div class="concept-card-top">
                  <div>
                    <h3 class="concept-title">${esc(c.title)}</h3>
                  </div>
                  <div class="row-actions">
                    <span class="tag tag-live">${esc(c.topic || "Concept")}</span>
                    ${masteryTag}
                  </div>
                </div>
                <p class="concept-explanation">${esc(c.explanation)}</p>
                <blockquote class="quote-box">&ldquo;${esc(c.quote)}&rdquo;</blockquote>
                <button type="button" class="play-ts-btn" data-play-lec="${esc(lec.id)}" data-play-sec="${c.start_sec}" data-play-label="${esc(c.title)}">
                  &#9654; Hear explanation at ${fmtTime(c.start_sec)}
                </button>
              </article>
            `;
          })
          .join("")}
      </div>

      <details class="transcript-details">
        <summary>Full timestamped transcript (${(lec.segments || []).length} segments — click any line to hear it)</summary>
        <div>
          ${(lec.segments || [])
            .map(
              (s) => `
              <button type="button" class="seg-line" data-play-lec="${esc(lec.id)}" data-play-sec="${s.start}" data-play-label="Transcript segment">
                <span class="seg-ts">${fmtTime(s.start)}</span>
                <span>${esc(s.text)}</span>
              </button>`
            )
            .join("")}
        </div>
      </details>
    `;

    root.querySelectorAll("[data-play-lec]").forEach((btn) => {
      btn.addEventListener("click", () =>
        playAtTimestamp(btn.dataset.playLec, Number(btn.dataset.playSec), btn.dataset.playLabel)
      );
    });
    $("drill-this-btn").addEventListener("click", () => switchView("quiz"));
    wireDeleteBtn(lec.id);
  }

  function wireDeleteBtn(lecId) {
    const btn = $("delete-lec-btn");
    if (!btn) return;
    btn.addEventListener("click", async () => {
      await fetch(`/api/lectures/${encodeURIComponent(lecId)}`, { method: "DELETE" });
      showToast("Lecture removed");
      await fetchLectures();
    });
  }

  function renderQuizView() {
    const root = $("view-quiz");
    if (!state.quizQueue.length) {
      root.innerHTML = `
        <h1 class="page-title">Weak-Spot Weekly Quiz</h1>
        <p class="page-lead">No ready quiz questions yet. Transcribe a lecture on the left to build your personalized revision drill.</p>
      `;
      return;
    }

    if (state.quizIndex >= state.quizQueue.length) {
      root.innerHTML = `
        <h1 class="page-title">Weekly Revision Drill Complete</h1>
        <p class="page-lead">Your weak-spot priority weights have been updated. Any concept you missed will jump straight to the top of your next session.</p>
        <div class="row-actions">
          <button type="button" class="btn-primary" id="restart-quiz-btn">Run Weak-Spot Drill Again</button>
          <button type="button" class="btn-secondary" id="back-study-btn">Review Concept Cards</button>
        </div>
      `;
      $("restart-quiz-btn").addEventListener("click", loadQuizQueue);
      $("back-study-btn").addEventListener("click", () => switchView("study"));
      return;
    }

    const q = state.quizQueue[state.quizIndex];
    const priorityTag =
      q.attempts === 0
        ? `<span class="tag tag-sample">Untested concept</span>`
        : q.mastery_pct < 70
          ? `<span class="tag tag-weak">High-priority weak spot · ${q.mastery_pct}% (${q.correct}/${q.attempts})</span>`
          : `<span class="tag tag-ok">Retention check · ${q.mastery_pct}%</span>`;

    const keys = ["A", "B", "C", "D"];
    let feedbackHtml = "";
    if (state.quizAnswered) {
      const isRight = state.quizAnswered.correct;
      feedbackHtml = `
        <div class="quiz-feedback ${isRight ? "is-right" : "is-miss"}">
          <strong>${isRight ? "Spot on — mastery updated." : "Missed — let's fix this gap at the exact lecture moment."}</strong>
          <span>${esc(q.explanation)}</span>
          <blockquote class="quote-box">&ldquo;${esc(q.quote)}&rdquo;</blockquote>
          <div class="row-actions">
            <button type="button" class="play-ts-btn" id="quiz-replay-btn">
              &#9654; Replay professor at ${fmtTime(q.start_sec)}
            </button>
            <button type="button" class="btn-forest" id="quiz-next-btn">
              ${state.quizIndex + 1 < state.quizQueue.length ? "Next Question &rarr;" : "Finish Drill"}
            </button>
          </div>
        </div>
      `;
    }

    root.innerHTML = `
      <div class="quiz-card">
        <div class="quiz-meta">
          <span>Question ${state.quizIndex + 1} of ${state.quizQueue.length} &middot; ${esc(q.lecture_title)}</span>
          <div class="row-actions">
            <span class="tag tag-live">${esc(q.topic)}</span>
            ${priorityTag}
          </div>
        </div>
        <h1 class="quiz-prompt">${esc(q.prompt)}</h1>
        <div class="option-list">
          ${q.options
            .map((opt, idx) => {
              let cls = "option-btn";
              if (state.quizAnswered) {
                if (idx === q.answer_index) cls += " is-correct";
                else if (idx === state.quizAnswered.chosenIndex) cls += " is-wrong";
              }
              return `
                <button type="button" class="${cls}" data-opt-idx="${idx}" ${state.quizAnswered ? "disabled" : ""}>
                  <span class="option-key">${keys[idx] || idx + 1}</span>
                  <span>${esc(opt)}</span>
                </button>`;
            })
            .join("")}
        </div>
        ${feedbackHtml}
      </div>
    `;

    if (!state.quizAnswered) {
      root.querySelectorAll("[data-opt-idx]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const chosenIndex = Number(btn.dataset.optIdx);
          const correct = chosenIndex === q.answer_index;
          state.quizAnswered = { chosenIndex, correct };
          renderQuizView();
          await fetch("/api/quiz/attempt", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ lecture_id: q.lecture_id, card_id: q.card_id, correct })
          });
          await fetchLectures();
        });
      });
    } else {
      $("quiz-replay-btn").addEventListener("click", () => playAtTimestamp(q.lecture_id, q.start_sec, q.topic));
      $("quiz-next-btn").addEventListener("click", () => {
        state.quizIndex += 1;
        state.quizAnswered = null;
        renderQuizView();
      });
    }
  }

  function switchView(viewName) {
    state.view = viewName;
    document.querySelectorAll(".nav-pill").forEach((b) => {
      b.setAttribute("aria-selected", String(b.dataset.view === viewName));
    });
    $("view-study").hidden = viewName !== "study";
    $("view-quiz").hidden = viewName !== "quiz";
    $("view-search").hidden = viewName !== "search";

    if (viewName === "study") renderStudyView();
    if (viewName === "quiz") loadQuizQueue();
  }

  /* ---------- Event Wiring ---------- */
  function showIngestError(msg) {
    const el = $("ingest-error");
    if (!msg) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.hidden = false;
    el.textContent = msg;
  }

  async function submitLectureUrl(url, title) {
    showIngestError("");
    const btn = $("submit-url-btn");
    btn.disabled = true;
    btn.textContent = "Submitting to WhipScribe…";
    try {
      const res = await fetch("/api/lectures/url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, title })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not submit URL");
      $("lecture-url").value = "";
      $("lecture-title").value = "";
      state.selectedLectureId = data.lecture.id;
      showToast(data.replayed ? "Loaded existing WhipScribe job (idempotent)" : "Submitted to WhipScribe — transcribing live!");
      await fetchLectures();
      switchView("study");
    } catch (err) {
      showIngestError(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = "Transcribe & Build Cards";
    }
  }

  async function uploadLectureFile(file) {
    showIngestError("");
    showToast(`Uploading ${file.name} to WhipScribe…`);
    try {
      const res = await fetch(`/api/lectures/upload?language=auto`, {
        method: "POST",
        headers: {
          "Content-Type": file.type || "audio/mpeg",
          "X-Filename": encodeURIComponent(file.name)
        },
        body: file
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Upload failed");
      state.selectedLectureId = data.lecture.id;
      showToast("Uploaded to WhipScribe — transcribing live!");
      await fetchLectures();
      switchView("study");
    } catch (err) {
      showIngestError(err.message);
    }
  }

  function init() {
    document.querySelectorAll(".nav-pill").forEach((b) =>
      b.addEventListener("click", () => switchView(b.dataset.view))
    );

    $("url-form").addEventListener("submit", (e) => {
      e.preventDefault();
      submitLectureUrl($("lecture-url").value.trim(), $("lecture-title").value.trim());
    });

    $("live-demo-btn").addEventListener("click", () => {
      submitLectureUrl(
        "https://www.archive.org/download/testmp3testfile/mpthreetest.mp3",
        "WhipScribe Live Audio Smoke Clip"
      );
    });

    const dz = $("file-dropzone");
    const fi = $("file-input");
    fi.addEventListener("change", () => {
      if (fi.files?.[0]) uploadLectureFile(fi.files[0]);
      fi.value = "";
    });
    dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("is-drag"); });
    dz.addEventListener("dragleave", () => dz.classList.remove("is-drag"));
    dz.addEventListener("drop", (e) => {
      e.preventDefault();
      dz.classList.remove("is-drag");
      if (e.dataTransfer.files?.[0]) uploadLectureFile(e.dataTransfer.files[0]);
    });

    // Global cross-lecture search
    $("search-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const q = $("global-search-input").value.trim();
      const out = $("search-results");
      if (!q) { out.innerHTML = ""; return; }
      const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      if (!data.matches.length) {
        out.innerHTML = `<div class="banner banner-info">No transcript lines matched &ldquo;${esc(q)}&rdquo;.</div>`;
        return;
      }
      out.innerHTML = data.matches
        .map(
          (m) => `
          <div class="search-result">
            <div class="lecture-item-meta">
              <strong>${esc(m.lecture_title)}</strong>
              <span>&middot;</span>
              <span class="tag tag-live">${fmtTime(m.start_sec)}</span>
            </div>
            <div style="font-size:14px;line-height:1.5;">&ldquo;${esc(m.text)}&rdquo;</div>
            <button type="button" class="play-ts-btn" data-search-lec="${esc(m.lecture_id)}" data-search-sec="${m.start_sec}">
              &#9654; Jump to ${fmtTime(m.start_sec)}
            </button>
          </div>`
        )
        .join("");
      out.querySelectorAll("[data-search-lec]").forEach((b) =>
        b.addEventListener("click", () => playAtTimestamp(b.dataset.searchLec, Number(b.dataset.searchSec), `Match for "${q}"`))
      );
    });

    // Built-in Live MCP Tester
    document.querySelectorAll("[data-mcp-test]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const mode = btn.dataset.mcpTest;
        const rpc =
          mode === "tools/list"
            ? { jsonrpc: "2.0", id: 1, method: "tools/list" }
            : mode === "get_weak_spots"
              ? { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_weak_spots", arguments: { limit: 5 } } }
              : { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "search_lecture_quotes", arguments: { query: "Nyquist" } } };

        const res = await fetch("/api/mcp", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(rpc)
        });
        const data = await res.json();
        const innerText = data?.result?.content?.[0]?.text;
        if (innerText) {
          try {
            const parsedInner = JSON.parse(innerText);
            $("mcp-output").textContent = JSON.stringify({ jsonrpc: data.jsonrpc, id: data.id, tool_result: parsedInner }, null, 2);
            return;
          } catch (_) {}
        }
        $("mcp-output").textContent = JSON.stringify(data, null, 2);
      });
    });

    $("dock-close-btn").addEventListener("click", () => {
      $("evidence-audio").pause();
      $("audio-dock").hidden = true;
    });

    fetchStatus();
    fetchLectures();
  }

  init();
})();
