/* WhipScribe Mobile Transcript Reader — Interactive Prototype Controller
 * Zero dependencies. Synthesizes a lightweight playable WAV blob on the fly so
 * click-to-seek, scrubbing, speed controls, and active-segment sync all work live.
 */
(function () {
  "use strict";

  const SPEEDS = [0.8, 1, 1.25, 1.5, 2];

  const state = {
    docKey: "single",
    viewMode: "ready", // ready | processing | load-failure | not-yours
    activeTab: "transcript", // transcript | summary | chat
    signedIn: false,
    audioAvailable: true,
    isPlaying: false,
    currentTime: 0,
    speedIndex: 1,
    searchOpen: false,
    searchQuery: "",
    matchIndices: [],
    currentMatch: 0,
    keyboardUp: false,
    activeSpeakerFilter: "all",
    selectedSegId: null,
    selectedQuote: null,
    scrolled: false,
    openSheet: null, // export | more | settings | auth | demo | null
    authMode: "signup", // signup | signin
    showTimestamps: true,
    showSpeakers: true,
    textSize: "default",
    exportTimestamps: true,
    deleteArmed: false,
    chatMessages: []
  };

  const $ = (id) => document.getElementById(id);
  const audioEl = $("audio-el");
  let toastTimer = null;

  /* ---------- Lightweight Synthesized Playable WAV (Zero Repo Bloat) ---------- */
  function buildSampleWavUrl(durationSec) {
    const sampleRate = 8000;
    const totalSamples = Math.floor(sampleRate * durationSec);
    const buffer = new ArrayBuffer(44 + totalSamples);
    const view = new DataView(buffer);

    function writeStr(offset, str) {
      for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    }
    writeStr(0, "RIFF");
    view.setUint32(4, 36 + totalSamples, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 1, true); // Mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate, true);
    view.setUint16(32, 1, true);
    view.setUint16(34, 8, true); // 8-bit unsigned
    writeStr(36, "data");
    view.setUint32(40, totalSamples, true);

    // Soft speech-cadence harmonic envelope so audio playback feels gentle & real
    const freqs = [196, 220, 246.9, 174.6];
    for (let i = 0; i < totalSamples; i++) {
      const t = i / sampleRate;
      const phrase = Math.floor(t / 4) % freqs.length;
      const syllable = Math.max(0, Math.sin(2 * Math.PI * 3.4 * t));
      const f = freqs[phrase];
      const wave = 0.65 * Math.sin(2 * Math.PI * f * t) + 0.35 * Math.sin(2 * Math.PI * (f * 2) * t);
      const sample = 128 + Math.round(wave * syllable * 16);
      view.setUint8(44 + i, Math.max(0, Math.min(255, sample)));
    }
    return URL.createObjectURL(new Blob([buffer], { type: "audio/wav" }));
  }

  let audioUrlReady = false;
  function ensureAudioLoaded() {
    if (audioUrlReady) return;
    audioUrlReady = true;
    const doc = getDoc();
    audioEl.src = buildSampleWavUrl(Math.min(doc.durationSec, 110));
  }

  /* ---------- Helpers ---------- */
  function getDoc() {
    return window.WHIP_DATA[state.docKey];
  }

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${String(rem).padStart(2, "0")}`;
  }

  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 2400);
  }

  function escapeHtml(str) {
    return str
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function highlightMatches(text, query, isActiveSeg) {
    const safe = escapeHtml(text);
    if (!query.trim()) return safe;
    const escapedQuery = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(${escapedQuery})`, "gi");
    let first = true;
    return safe.replace(re, (m) => {
      const cls = isActiveSeg && first ? ' class="is-current-hit"' : "";
      first = false;
      return `<mark${cls}>${m}</mark>`;
    });
  }

  /* ---------- Render Functions ---------- */
  function renderHeader() {
    const doc = getDoc();
    const header = $("reader-header");
    header.classList.toggle("is-scrolled", state.scrolled && state.viewMode === "ready" && !state.searchOpen);
    header.classList.toggle("is-elevated", state.scrolled);

    // Fix stuck "Loading..." header on wrong-account state!
    if (state.viewMode === "not-yours") {
      $("doc-title").textContent = "Private recording";
      $("doc-meta").innerHTML = "<span>Access required</span>";
    } else if (state.viewMode === "load-failure") {
      $("doc-title").textContent = doc.title;
      $("doc-meta").innerHTML = "<span>Unable to load</span>";
    } else if (state.viewMode === "processing") {
      $("doc-title").textContent = doc.title;
      $("doc-meta").innerHTML = `<span>${doc.durationLabel}</span><span class="meta-sep">&middot;</span><span>Transcribing 64%</span>`;
    } else {
      $("doc-title").textContent = doc.title;
      // Clean metadata: NO stray trailing middle dots!
      const parts = [`<span>${doc.durationLabel}</span>`, `<span>${doc.language}</span>`];
      if (doc.isMultiSpeaker) {
        parts.push(`<span>${doc.speakers.length} speakers</span>`);
      }
      let metaHtml = parts.join('<span class="meta-sep">&middot;</span>');
      if (!state.signedIn && doc.previewPercent < 100) {
        metaHtml += `<button type="button" class="meta-preview-pill" id="meta-preview-btn">${doc.previewPercent}% preview</button>`;
      }
      $("doc-meta").innerHTML = metaHtml;
      const previewBtn = $("meta-preview-btn");
      if (previewBtn) {
        previewBtn.addEventListener("click", () => openAuthModal("signup"));
      }
    }

    const ready = state.viewMode === "ready";
    $("header-tabs-row").hidden = !ready || state.searchOpen;
    $("search-row").hidden = !ready || !state.searchOpen;
    $("search-open-btn").disabled = !ready;
    $("export-open-btn").disabled = !ready;
    $("more-btn").hidden = state.viewMode === "not-yours";

    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.setAttribute("aria-selected", String(btn.dataset.tab === state.activeTab));
    });

    // Multi-speaker filter strip
    const filterBar = $("speaker-filter-bar");
    if (ready && state.activeTab === "transcript" && doc.isMultiSpeaker && state.showSpeakers) {
      filterBar.hidden = false;
      const chips = [
        `<button type="button" class="speaker-chip" data-speaker="all" aria-pressed="${state.activeSpeakerFilter === "all"}">All (${doc.speakers.length})</button>`
      ];
      doc.speakers.forEach((sp) => {
        chips.push(
          `<button type="button" class="speaker-chip" data-speaker="${sp.id}" aria-pressed="${state.activeSpeakerFilter === sp.id}">` +
            `<span class="speaker-dot" style="background:${sp.dot}"></span>${escapeHtml(sp.name)}</button>`
        );
      });
      filterBar.innerHTML = chips.join("");
      filterBar.querySelectorAll(".speaker-chip").forEach((chip) => {
        chip.addEventListener("click", () => {
          state.activeSpeakerFilter = chip.dataset.speaker;
          render();
        });
      });
    } else {
      filterBar.hidden = true;
    }

    // Update desktop sidebar selection
    document.querySelectorAll(".sidebar-item").forEach((item) => {
      const matchDoc = item.dataset.switchDoc === state.docKey && state.viewMode === "ready";
      const matchProc = item.dataset.switchState === "processing" && state.viewMode === "processing";
      item.classList.toggle("is-active", Boolean(matchDoc || matchProc));
    });
  }

  function computeSearchMatches(segments) {
    const q = state.searchQuery.trim().toLowerCase();
    if (!q) {
      state.matchIndices = [];
      state.currentMatch = 0;
      return;
    }
    const hits = [];
    segments.forEach((seg, idx) => {
      if (seg.text.toLowerCase().includes(q)) hits.push(idx);
    });
    state.matchIndices = hits;
    if (state.currentMatch >= hits.length) state.currentMatch = 0;
  }

  function renderTranscript() {
    const doc = getDoc();
    const list = $("transcript-list");
    const visibleSegments = doc.segments.filter((seg) => {
      if (!doc.isMultiSpeaker || state.activeSpeakerFilter === "all") return true;
      return seg.speakerId === state.activeSpeakerFilter;
    });

    computeSearchMatches(visibleSegments);

    // Update search counter & buttons
    const countEl = $("search-count");
    if (state.searchQuery.trim()) {
      countEl.textContent = state.matchIndices.length
        ? `${state.currentMatch + 1}/${state.matchIndices.length}`
        : "0/0";
    } else {
      countEl.textContent = "";
    }
    $("search-prev-btn").disabled = state.matchIndices.length < 2;
    $("search-next-btn").disabled = state.matchIndices.length < 2;

    const activeMatchSegIdx = state.matchIndices.length ? state.matchIndices[state.currentMatch] : -1;

    if (!visibleSegments.length) {
      list.innerHTML = `<div class="state-panel"><p>No transcript lines match this speaker filter.</p></div>`;
      return;
    }

    const html = visibleSegments
      .map((seg, idx) => {
        const isActive = state.audioAvailable && state.currentTime >= seg.start && state.currentTime < seg.end;
        const isMatch = idx === activeMatchSegIdx;
        const isSelected = state.selectedSegId === seg.id;
        const renderedText = highlightMatches(seg.text, state.searchQuery, isMatch);

        if (doc.isMultiSpeaker) {
          const sp = doc.speakers.find((s) => s.id === seg.speakerId) || doc.speakers[0];
          const decisionHtml = seg.decision
            ? `<span class="decision-tag">${escapeHtml(seg.decision)}</span>`
            : "";
          return `
            <article class="turn-block speaker-theme-${sp.theme}${isActive ? " is-active" : ""}${isMatch ? " is-match-active" : ""}${isSelected ? " is-selected" : ""}" data-seg-id="${seg.id}" data-start="${seg.start}" tabindex="0">
              <div class="turn-header">
                <div class="turn-speaker">
                  <span class="speaker-avatar" aria-hidden="true">${escapeHtml(sp.initials)}</span>
                  <span class="speaker-name">${escapeHtml(sp.name)}</span>
                  <span class="speaker-role">${escapeHtml(sp.role)}</span>
                </div>
                <span class="turn-ts">${formatTime(seg.start)}</span>
              </div>
              <p class="seg-text">${renderedText}</p>
              ${decisionHtml}
            </article>
          `;
        }

        return `
          <article class="segment-row${isActive ? " is-active" : ""}${isMatch ? " is-match-active" : ""}${isSelected ? " is-selected" : ""}" data-seg-id="${seg.id}" data-start="${seg.start}" tabindex="0">
            <span class="seg-ts">${formatTime(seg.start)}</span>
            <p class="seg-text">${renderedText}</p>
          </article>
        `;
      })
      .join("");

    list.innerHTML = html;

    // Click to seek, or handle native text selection
    list.querySelectorAll("[data-seg-id]").forEach((el) => {
      el.addEventListener("click", () => {
        const sel = window.getSelection();
        if (sel && sel.toString().trim().length > 2) {
          selectQuote(el.dataset.segId, sel.toString().trim(), Number(el.dataset.start));
          return;
        }
        if (state.selectedSegId) {
          state.selectedSegId = null;
          state.selectedQuote = null;
        }
        const startSec = Number(el.dataset.start);
        seekTo(startSec, true);
      });
    });

    // Inline preview cutoff card (ONLY shown for free preview; no duplicate sticky banner!)
    const showPreview = !state.signedIn && doc.previewPercent < 100;
    $("preview-cutoff").hidden = !showPreview;
    $("desktop-preview-strip").hidden = !(showPreview && state.viewMode === "ready" && state.activeTab === "transcript");
  }

  function renderSummary() {
    const doc = getDoc();
    const s = doc.summary;
    $("panel-summary").innerHTML = `
      <div class="summary-section">
        <h2>Overview</h2>
        <p>${escapeHtml(s.overview)}</p>
      </div>
      <div class="summary-section">
        <h2>Key points</h2>
        <ul class="bullet-list">
          ${s.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join("")}
        </ul>
      </div>
      <div class="summary-section">
        <h2>Key quotes</h2>
        <div style="display:flex;flex-direction:column;gap:8px;">
          ${s.quotes
            .map(
              (q) => `
            <button type="button" class="quote-jump-btn" data-jump-sec="${q.start}">
              <span class="quote-jump-ts">${formatTime(q.start)}</span>
              <span>&ldquo;${escapeHtml(q.text)}&rdquo;</span>
            </button>`
            )
            .join("")}
        </div>
      </div>
      <div class="study-callout">
        <div class="study-callout-copy">
          <strong>Test your recall</strong>
          <span>3 quick questions grounded in this recording</span>
        </div>
        <button type="button" class="btn-secondary" id="summary-quiz-btn">Quiz me</button>
      </div>
    `;

    $("panel-summary").querySelectorAll("[data-jump-sec]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeTab = "transcript";
        seekTo(Number(btn.dataset.jumpSec), true);
      });
    });
    const qBtn = $("summary-quiz-btn");
    if (qBtn) {
      qBtn.addEventListener("click", () => {
        state.activeTab = "chat";
        state.chatMessages.push({
          role: "user",
          text: "Quiz me on the key decisions in this recording."
        });
        state.chatMessages.push({
          role: "assistant",
          text: "Question 1 of 3: Why did the mobile launch shift from October to the first week of November?",
          cite: { start: 29, label: "0:29" }
        });
        render();
      });
    }
  }

  function renderChat() {
    const doc = getDoc();
    if (!state.chatMessages.length) {
      state.chatMessages = doc.chatSeed.slice();
    }
    $("panel-chat").innerHTML = `
      <div class="chat-thread">
        ${state.chatMessages
          .map(
            (m) => `
          <div class="chat-bubble ${m.role}">
            ${escapeHtml(m.text)}
            ${
              m.cite
                ? `<button type="button" class="chat-cite" data-cite-sec="${m.cite.start}">&#9654; ${m.cite.label}</button>`
                : ""
            }
          </div>`
          )
          .join("")}
      </div>
      <form class="chat-composer" id="chat-form">
        <input type="text" id="chat-input" placeholder="Ask anything about ${escapeHtml(doc.title)}..." aria-label="Ask AI about this recording" />
        <button type="submit" class="btn-primary">Ask</button>
      </form>
    `;

    $("panel-chat").querySelectorAll("[data-cite-sec]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeTab = "transcript";
        seekTo(Number(btn.dataset.citeSec), true);
      });
    });

    $("chat-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const inp = $("chat-input");
      const val = inp.value.trim();
      if (!val) return;
      state.chatMessages.push({ role: "user", text: val });
      state.chatMessages.push({
        role: "assistant",
        text: "Based on the transcript, enterprise revenue finished 11% above forecast while self-serve conversion slipped 1.5 points after July's onboarding change.",
        cite: { start: 10, label: "0:10" }
      });
      render();
    });
  }

  function renderDock() {
    const dock = $("bottom-dock");
    const main = $("reader-main");
    const doc = getDoc();

    const showDock = state.viewMode === "ready";
    dock.hidden = !showDock;
    dock.classList.toggle("is-keyboard-hidden", state.keyboardUp);
    $("keyboard-sim").hidden = !state.keyboardUp;
    main.classList.toggle("no-dock-pad", !showDock || !state.audioAvailable);

    if (!showDock) return;

    const hasSelection = Boolean(state.selectedQuote);
    $("dock-selection").hidden = !hasSelection;
    $("dock-player").hidden = hasSelection || !state.audioAvailable;
    $("dock-no-audio").hidden = hasSelection || state.audioAvailable;

    if (hasSelection) {
      const playSelBtn = $("sel-play-btn");
      playSelBtn.hidden = !state.audioAvailable;
      $("sel-play-label").textContent = `Play ${formatTime(state.selectedQuote.start)}`;
      return;
    }

    if (state.audioAvailable) {
      const scrubber = $("audio-scrubber");
      scrubber.max = String(doc.durationSec);
      scrubber.value = String(state.currentTime);
      const pct = doc.durationSec > 0 ? (state.currentTime / doc.durationSec) * 100 : 0;
      scrubber.style.setProperty("--progress", `${pct.toFixed(1)}%`);
      $("player-time").textContent = `${formatTime(state.currentTime)} / ${formatTime(doc.durationSec)}`;
      $("play-icon").hidden = state.isPlaying;
      $("pause-icon").hidden = !state.isPlaying;
      $("play-btn").setAttribute("aria-label", state.isPlaying ? "Pause audio" : "Play audio");
      $("speed-btn").innerHTML = `${SPEEDS[state.speedIndex]}&times;`;
      $("speed-btn").setAttribute("aria-label", `Playback speed ${SPEEDS[state.speedIndex]}x`);
    }
  }

  function renderMoreMenu() {
    const items = [];
    // Trimmed from 9 flat items -> 4 clear, grouped, icon-led items!
    items.push(`
      <button type="button" class="menu-row" id="more-reading-view">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h10" /></svg>
        <span class="menu-row-text">
          <span class="menu-row-label">Reading view</span>
          <span class="menu-row-hint">Timestamps, speakers, text size</span>
        </span>
      </button>
    `);

    if (state.signedIn) {
      items.push(`
        <button type="button" class="menu-row" id="more-rename">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>
          <span class="menu-row-text"><span class="menu-row-label">Rename recording</span></span>
        </button>
      `);
    }

    items.push(`
      <button type="button" class="menu-row" id="more-details">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 16v-4m0-4h.01" /></svg>
        <span class="menu-row-text">
          <span class="menu-row-label">File details</span>
          <span class="menu-row-hint">${escapeHtml(getDoc().fileSize)} &middot; ${escapeHtml(getDoc().createdAt)}</span>
        </span>
      </button>
    `);

    items.push('<div class="menu-divider"></div>');

    if (state.signedIn) {
      items.push(`
        <button type="button" class="menu-row is-danger" id="more-delete">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" /></svg>
          <span class="menu-row-text">
            <span class="menu-row-label">${state.deleteArmed ? "Tap again to move to Trash" : "Move to Trash"}</span>
            <span class="menu-row-hint">${state.deleteArmed ? "Recoverable from Trash for 30 days" : "Removes from your library"}</span>
          </span>
        </button>
      `);
    } else {
      items.push(`
        <button type="button" class="menu-row" id="more-signin">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3" /></svg>
          <span class="menu-row-text">
            <span class="menu-row-label">Sign in</span>
            <span class="menu-row-hint">Unlock full transcript, rename, and save</span>
          </span>
        </button>
      `);
    }

    $("more-menu-items").innerHTML = items.join("");

    $("more-reading-view").addEventListener("click", () => {
      state.openSheet = "settings";
      render();
    });
    $("more-details").addEventListener("click", () => {
      closeAllSheets();
      showToast(`${getDoc().title} · ${getDoc().fileSize}`);
    });
    const renameBtn = $("more-rename");
    if (renameBtn) {
      renameBtn.addEventListener("click", () => {
        closeAllSheets();
        showToast("Inline title rename ready");
      });
    }
    const delBtn = $("more-delete");
    if (delBtn) {
      delBtn.addEventListener("click", () => {
        if (!state.deleteArmed) {
          state.deleteArmed = true;
          renderMoreMenu();
          return;
        }
        state.deleteArmed = false;
        closeAllSheets();
        showToast("Moved to Trash (undo available)");
      });
    }
    const signInBtn = $("more-signin");
    if (signInBtn) {
      signInBtn.addEventListener("click", () => openAuthModal("signin"));
    }
  }

  function renderSheets() {
    $("sheet-export").hidden = state.openSheet !== "export";
    $("sheet-more").hidden = state.openSheet !== "more";
    $("sheet-settings").hidden = state.openSheet !== "settings";
    $("modal-auth").hidden = state.openSheet !== "auth";
    $("sheet-demo").hidden = state.openSheet !== "demo";

    if (state.openSheet === "export") {
      const doc = getDoc();
      $("export-filename").textContent = doc.title;
      $("export-preview-notice").hidden = state.signedIn || doc.previewPercent >= 100;
      $("export-ts-switch").setAttribute("aria-checked", String(state.exportTimestamps));
    }
    if (state.openSheet === "more") {
      renderMoreMenu();
    }
    if (state.openSheet === "settings") {
      $("toggle-timestamps").setAttribute("aria-checked", String(state.showTimestamps));
      $("toggle-speakers").setAttribute("aria-checked", String(state.showSpeakers));
      document.querySelectorAll(".seg-opt").forEach((b) => {
        b.setAttribute("aria-pressed", String(b.dataset.size === state.textSize));
      });
    }
    if (state.openSheet === "auth") {
      const isSignup = state.authMode === "signup";
      $("auth-tab-signup").setAttribute("aria-selected", String(isSignup));
      $("auth-tab-signin").setAttribute("aria-selected", String(!isSignup));
      $("auth-modal-title").textContent = isSignup ? `Keep reading ${getDoc().title}` : "Welcome back";
      $("auth-modal-desc").textContent = isSignup
        ? "Unlock the remaining 56 seconds and save to your library. First transcript is free — no credit card."
        : "Sign in to open your full transcripts and library.";
      $("auth-submit-btn").textContent = isSignup ? "Create free account" : "Sign in";
      // Fixes the Sign-up "Forgot password?" bug!
      $("forgot-pw-wrap").hidden = isSignup;
    }
  }

  function renderPanels() {
    const ready = state.viewMode === "ready";
    $("panel-transcript").hidden = !(ready && state.activeTab === "transcript");
    $("panel-summary").hidden = !(ready && state.activeTab === "summary");
    $("panel-chat").hidden = !(ready && state.activeTab === "chat");
    $("panel-processing").hidden = state.viewMode !== "processing";
    $("panel-load-failure").hidden = state.viewMode !== "load-failure";
    $("panel-not-yours").hidden = state.viewMode !== "not-yours";

    if (ready) {
      if (state.activeTab === "transcript") renderTranscript();
      if (state.activeTab === "summary") renderSummary();
      if (state.activeTab === "chat") renderChat();
    }
  }

  function render() {
    document.documentElement.dataset.textSize = state.textSize;
    document.documentElement.dataset.showTimestamps = String(state.showTimestamps);
    document.documentElement.dataset.showSpeakers = String(state.showSpeakers);

    renderHeader();
    renderPanels();
    renderDock();
    renderSheets();
  }

  /* ---------- Actions ---------- */
  function closeAllSheets() {
    state.openSheet = null;
    state.deleteArmed = false;
    render();
  }

  function openAuthModal(mode) {
    state.authMode = mode;
    state.openSheet = "auth";
    render();
  }

  function seekTo(sec, autoplay) {
    const doc = getDoc();
    state.currentTime = Math.max(0, Math.min(doc.durationSec, sec));
    if (state.audioAvailable) {
      ensureAudioLoaded();
      try {
        audioEl.currentTime = Math.min(state.currentTime, audioEl.duration || state.currentTime);
      } catch (_) {}
      if (autoplay) {
        audioEl.play().catch(() => {});
        state.isPlaying = true;
      }
    }
    render();
  }

  function selectQuote(segId, text, start) {
    state.selectedSegId = segId;
    state.selectedQuote = { text, start };
    render();
  }

  function scrollToActiveMatch() {
    const hit = document.querySelector(".is-match-active");
    if (hit) hit.scrollIntoView({ behavior: "instant", block: "center" });
  }

  /* ---------- Demo State Presets (URL `?state=...` & Switcher Sheet) ---------- */
  const PRESETS = [
    { id: "reader", label: "Reader (Preview)" },
    { id: "four-speakers", label: "4 Speakers (320px)" },
    { id: "processing", label: "Processing (NEW)" },
    { id: "scrolled", label: "Scrolled Header" },
    { id: "preview-boundary", label: "Preview Boundary" },
    { id: "search", label: "Inline Search" },
    { id: "search-keyboard", label: "Search + Keyboard" },
    { id: "export", label: "Share & Download" },
    { id: "more", label: "More Menu (4 items)" },
    { id: "more-signed-in", label: "More (Signed In)" },
    { id: "settings", label: "Reading View" },
    { id: "selection", label: "Text Selection Bar" },
    { id: "signup", label: "Keep Reading Signup" },
    { id: "load-failure", label: "Load Failure (503)" },
    { id: "not-yours", label: "Wrong Account" },
    { id: "no-audio", label: "No Audio (Collapsed)" }
  ];

  function applyPreset(presetId) {
    // Reset to clean baseline first
    state.docKey = "single";
    state.viewMode = "ready";
    state.activeTab = "transcript";
    state.signedIn = false;
    state.audioAvailable = true;
    state.isPlaying = false;
    state.currentTime = 0;
    state.searchOpen = false;
    state.searchQuery = "";
    state.keyboardUp = false;
    state.activeSpeakerFilter = "all";
    state.selectedSegId = null;
    state.selectedQuote = null;
    state.scrolled = false;
    state.openSheet = null;
    state.textSize = "default";
    state.showTimestamps = true;
    state.showSpeakers = true;
    window.scrollTo(0, 0);

    switch (presetId) {
      case "four-speakers":
        state.docKey = "fourSpeakers";
        state.signedIn = true;
        state.currentTime = 52;
        break;
      case "processing":
        state.viewMode = "processing";
        break;
      case "scrolled":
        state.scrolled = true;
        state.currentTime = 24;
        break;
      case "preview-boundary":
        state.scrolled = true;
        break;
      case "search":
        state.searchOpen = true;
        state.searchQuery = "onboarding";
        break;
      case "search-keyboard":
        state.searchOpen = true;
        state.searchQuery = "onboarding";
        state.keyboardUp = true;
        break;
      case "export":
        state.openSheet = "export";
        break;
      case "more":
        state.openSheet = "more";
        state.signedIn = false;
        break;
      case "more-signed-in":
        state.openSheet = "more";
        state.signedIn = true;
        break;
      case "settings":
        state.docKey = "fourSpeakers";
        state.signedIn = true;
        state.openSheet = "settings";
        break;
      case "selection":
        state.selectedSegId = "s2";
        state.selectedQuote = {
          text: "Revenue came in 11% above forecast.",
          start: 9
        };
        break;
      case "signup":
        state.authMode = "signup";
        state.openSheet = "auth";
        break;
      case "load-failure":
        state.viewMode = "load-failure";
        break;
      case "not-yours":
        state.viewMode = "not-yours";
        break;
      case "no-audio":
        state.audioAvailable = false;
        break;
      default:
        break;
    }

    render();

    if (presetId === "search" || presetId === "search-keyboard") {
      $("search-input").value = state.searchQuery;
      scrollToActiveMatch();
    }
    if (presetId === "preview-boundary") {
      const cutoff = $("preview-cutoff");
      if (cutoff) cutoff.scrollIntoView({ behavior: "instant", block: "end" });
    }
    if (presetId === "scrolled") {
      const target = document.querySelector('[data-seg-id="s4"]');
      if (target) target.scrollIntoView({ behavior: "instant", block: "start" });
    }
  }

  /* ---------- Event Wiring ---------- */
  function initEvents() {
    // Tabs
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeTab = btn.dataset.tab;
        render();
      });
    });

    // Header actions
    $("back-btn").addEventListener("click", () => showToast("Back to Library"));
    $("more-btn").addEventListener("click", () => {
      state.openSheet = "more";
      render();
    });
    $("export-open-btn").addEventListener("click", () => {
      state.openSheet = "export";
      render();
    });

    // Inline Search (auto-collapses audio dock while typing!)
    $("search-open-btn").addEventListener("click", () => {
      state.searchOpen = true;
      render();
      $("search-input").focus();
    });
    $("search-close-btn").addEventListener("click", () => {
      state.searchOpen = false;
      state.searchQuery = "";
      state.keyboardUp = false;
      $("search-input").value = "";
      render();
    });
    $("search-input").addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      state.currentMatch = 0;
      render();
      scrollToActiveMatch();
    });
    $("search-next-btn").addEventListener("click", () => {
      if (!state.matchIndices.length) return;
      state.currentMatch = (state.currentMatch + 1) % state.matchIndices.length;
      render();
      scrollToActiveMatch();
    });
    $("search-prev-btn").addEventListener("click", () => {
      if (!state.matchIndices.length) return;
      state.currentMatch = (state.currentMatch - 1 + state.matchIndices.length) % state.matchIndices.length;
      render();
      scrollToActiveMatch();
    });

    // Audio player controls
    $("play-btn").addEventListener("click", () => {
      if (!state.audioAvailable) return;
      ensureAudioLoaded();
      if (state.isPlaying) {
        audioEl.pause();
        state.isPlaying = false;
      } else {
        audioEl.playbackRate = SPEEDS[state.speedIndex];
        audioEl.play().catch(() => {});
        state.isPlaying = true;
      }
      renderDock();
    });
    $("skip-back-btn").addEventListener("click", () => seekTo(state.currentTime - 5, state.isPlaying));
    $("skip-fwd-btn").addEventListener("click", () => seekTo(state.currentTime + 5, state.isPlaying));
    $("speed-btn").addEventListener("click", () => {
      state.speedIndex = (state.speedIndex + 1) % SPEEDS.length;
      audioEl.playbackRate = SPEEDS[state.speedIndex];
      renderDock();
    });
    $("audio-scrubber").addEventListener("input", (e) => {
      seekTo(Number(e.target.value), state.isPlaying);
    });
    audioEl.addEventListener("timeupdate", () => {
      if (!state.isPlaying) return;
      state.currentTime = audioEl.currentTime;
      renderDock();
      renderTranscript();
    });
    audioEl.addEventListener("ended", () => {
      state.isPlaying = false;
      renderDock();
    });

    // Selection Bar actions
    $("sel-copy-btn").addEventListener("click", () => {
      if (!state.selectedQuote) return;
      const formatted = `[${formatTime(state.selectedQuote.start)}] "${state.selectedQuote.text}"`;
      navigator.clipboard?.writeText(formatted).catch(() => {});
      state.selectedSegId = null;
      state.selectedQuote = null;
      render();
      showToast("Quote copied with timestamp");
    });
    $("sel-play-btn").addEventListener("click", () => {
      if (!state.selectedQuote) return;
      const t = state.selectedQuote.start;
      state.selectedSegId = null;
      state.selectedQuote = null;
      seekTo(t, true);
    });
    $("sel-ask-btn").addEventListener("click", () => {
      if (!state.selectedQuote) return;
      const q = state.selectedQuote;
      state.selectedSegId = null;
      state.selectedQuote = null;
      state.activeTab = "chat";
      state.chatMessages.push({ role: "user", text: `Explain this quote (${formatTime(q.start)}): "${q.text}"` });
      state.chatMessages.push({
        role: "assistant",
        text: "This line highlights the primary driver of the quarterly outperformance — three enterprise contracts closing a quarter ahead of plan.",
        cite: { start: q.start, label: formatTime(q.start) }
      });
      render();
    });
    $("sel-clear-btn").addEventListener("click", () => {
      state.selectedSegId = null;
      state.selectedQuote = null;
      window.getSelection()?.removeAllRanges();
      render();
    });

    // Export Sheet actions
    $("export-copy-btn").addEventListener("click", () => {
      const txt = getDoc().segments.map((s) => `${formatTime(s.start)} ${s.text}`).join("\n");
      navigator.clipboard?.writeText(txt).catch(() => {});
      closeAllSheets();
      showToast("Transcript copied to clipboard");
    });
    $("export-ts-switch").addEventListener("click", () => {
      state.exportTimestamps = !state.exportTimestamps;
      renderSheets();
    });
    document.querySelectorAll("[data-export-format]").forEach((btn) => {
      btn.addEventListener("click", () => {
        closeAllSheets();
        showToast(`Prepared ${btn.dataset.exportFormat}`);
      });
    });
    $("translate-lang-select").addEventListener("change", (e) => {
      $("translate-export-btn").disabled = !e.target.value;
    });
    $("translate-export-btn").addEventListener("click", () => {
      const lang = $("translate-lang-select").selectedOptions[0].textContent;
      closeAllSheets();
      showToast(`Translating subtitles to ${lang}`);
    });

    // Reading View Sheet controls (instant live updates!)
    $("toggle-timestamps").addEventListener("click", () => {
      state.showTimestamps = !state.showTimestamps;
      render();
    });
    $("toggle-speakers").addEventListener("click", () => {
      state.showSpeakers = !state.showSpeakers;
      render();
    });
    document.querySelectorAll(".seg-opt").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.textSize = btn.dataset.size;
        render();
      });
    });

    // Auth Modal
    document.querySelectorAll("[data-open-signup]").forEach((b) =>
      b.addEventListener("click", () => openAuthModal("signup"))
    );
    document.querySelectorAll("[data-open-signin]").forEach((b) =>
      b.addEventListener("click", () => openAuthModal("signin"))
    );
    $("desktop-signup-btn").addEventListener("click", () => openAuthModal("signup"));
    $("desktop-signin-btn").addEventListener("click", () => openAuthModal("signin"));
    $("auth-tab-signup").addEventListener("click", () => {
      state.authMode = "signup";
      renderSheets();
    });
    $("auth-tab-signin").addEventListener("click", () => {
      state.authMode = "signin";
      renderSheets();
    });
    $("pw-toggle-btn").addEventListener("click", () => {
      const pw = $("auth-password");
      const show = pw.type === "password";
      pw.type = show ? "text" : "password";
      $("pw-toggle-btn").textContent = show ? "Hide" : "Show";
      $("pw-toggle-btn").setAttribute("aria-label", show ? "Hide password" : "Show password");
    });
    $("auth-form").addEventListener("submit", (e) => {
      e.preventDefault();
      state.signedIn = true;
      state.viewMode = "ready";
      closeAllSheets();
      showToast("Signed in — full transcript unlocked");
    });
    $("auth-google-btn").addEventListener("click", () => {
      state.signedIn = true;
      state.viewMode = "ready";
      closeAllSheets();
      showToast("Signed in with Google");
    });

    // Error / Processing / Wrong Account recovery buttons
    $("retry-load-btn").addEventListener("click", () => {
      state.viewMode = "ready";
      render();
      showToast("Transcript loaded");
    });
    $("failure-back-btn").addEventListener("click", () => showToast("Returned to Library"));
    $("processing-back-btn").addEventListener("click", () => showToast("Saved in background — returned to Library"));
    $("not-yours-library-btn").addEventListener("click", () => showToast("Opened your library"));

    // Desktop Sidebar switching
    document.querySelectorAll(".sidebar-item[data-switch-doc]").forEach((item) => {
      item.addEventListener("click", () => {
        state.docKey = item.dataset.switchDoc;
        state.viewMode = "ready";
        state.signedIn = state.docKey === "fourSpeakers";
        state.activeTab = "transcript";
        state.chatMessages = [];
        render();
      });
    });
    document.querySelector('.sidebar-item[data-switch-state="processing"]').addEventListener("click", () => {
      state.viewMode = "processing";
      render();
    });

    // Sheet close buttons, backdrop clicks, Escape key
    document.querySelectorAll("[data-close-sheet]").forEach((btn) => btn.addEventListener("click", closeAllSheets));
    document.querySelectorAll(".sheet-backdrop, .modal-backdrop").forEach((backdrop) => {
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) closeAllSheets();
      });
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && state.openSheet) closeAllSheets();
    });

    // Scroll-aware header collapse
    window.addEventListener(
      "scroll",
      () => {
        const shouldCollapse = window.scrollY > 44;
        if (shouldCollapse !== state.scrolled) {
          state.scrolled = shouldCollapse;
          renderHeader();
        }
      },
      { passive: true }
    );

    // Prototype State Switcher UI
    $("demo-fab").addEventListener("click", () => {
      state.openSheet = "demo";
      render();
    });
    $("demo-state-grid").innerHTML = PRESETS.map(
      (p) => `<button type="button" class="demo-state-btn" data-preset="${p.id}">${escapeHtml(p.label)}</button>`
    ).join("");
    $("demo-state-grid").querySelectorAll(".demo-state-btn").forEach((btn) => {
      btn.addEventListener("click", () => applyPreset(btn.dataset.preset));
    });
  }

  /* ---------- Boot ---------- */
  initEvents();
  const params = new URLSearchParams(window.location.search);
  if (params.get("shot") === "1") {
    $("demo-fab").hidden = true;
  }
  const initialState = params.get("state");
  if (initialState) {
    applyPreset(initialState);
  } else {
    render();
  }
})();
