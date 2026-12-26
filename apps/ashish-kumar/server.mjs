#!/usr/bin/env node
/**
 * LectureLoop Server — Zero-dependency Node.js 20+ server bridging:
 *   - WhipScribe Public API v1 (file upload, direct upload >15MB, URL transcribe, ETag polling, insights, playback URL)
 *   - Grounded Concept Card & Weak-Spot Quiz Engine
 *   - Built-in Streamable HTTP MCP Server (`/api/mcp`)
 *   - Editorial Paper-and-Olive Web UI (`public/`)
 */
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildWeightedQuizQueue,
  exportAnkiTsv,
  exportMarkdownNotes,
  recordQuizAttempt
} from "./src/mastery.mjs";
import { handleMcpRpc } from "./src/mcp.mjs";
import { LectureStore } from "./src/store.mjs";
import { generateStudyPack } from "./src/study-engine.mjs";
import { WhipScribeClient, WhipScribeError } from "./src/whipscribe.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");

// Load local .env if present (never overrides already-exported shell env vars)
function loadLocalEnv() {
  const envPath = path.join(__dirname, ".env");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (!process.env[key] && val) process.env[key] = val;
  }
}
loadLocalEnv();

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png"
};

function sendJson(res, status, data, extraHeaders = {}) {
  const body = data === null ? "" : JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders
  });
  res.end(body);
}

function readRawBody(req, maxBytes = 60 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new WhipScribeError("File exceeds 60 MB local upload limit.", { status: 413, code: "FILE_TOO_LARGE" }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function readJsonBody(req) {
  const raw = await readRawBody(req, 2 * 1024 * 1024);
  if (!raw.length) return {};
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    throw new WhipScribeError("Invalid JSON request body.", { status: 400, code: "BAD_JSON" });
  }
}

export function createLectureLoopServer({ store = new LectureStore(), whip = new WhipScribeClient() } = {}) {
  const activePolls = new Set();

  /**
   * Poll a WhipScribe job until terminal state (`done` or `failed`), then fetch
   * transcript + insights + playback URL and generate grounded Concept Cards & Quiz.
   */
  async function syncLectureJob(lectureId) {
    if (activePolls.has(lectureId)) return;
    activePolls.add(lectureId);

    try {
      let etag = null;
      for (let step = 0; step < 120; step++) {
        const lec = store.get(lectureId);
        if (!lec || !lec.job_id) return;

        let pollRes;
        try {
          pollRes = await whip.getJob(lec.job_id, { claimToken: lec.claim_token, etag });
        } catch (err) {
          store.upsert({
            ...lec,
            status: "failed",
            error: err.message,
            error_code: err.code || "POLL_FAILED",
            retryable: err.status >= 500 || err.status === 429
          });
          return;
        }

        if (pollRes.etag) etag = pollRes.etag;

        if (!pollRes.notModified && pollRes.data) {
          const job = pollRes.data;
          const updated = {
            ...lec,
            title: lec.user_title || job.filename || lec.title,
            duration_sec: Number(job.audio_duration_seconds || lec.duration_sec || 0),
            language: job.language || job.probe_language || lec.language || "auto",
            progress: Number(job.progress ?? lec.progress ?? 0),
            locked: Boolean(job.locked),
            unlock_url: job.unlock_url || lec.unlock_url || null,
            preview: job.preview || lec.preview || null,
            speech_detected: job.speech_detected !== undefined ? Boolean(job.speech_detected) : true
          };

          if (job.status === "failed") {
            store.upsert({
              ...updated,
              status: "failed",
              error: job.error || "WhipScribe could not transcribe this recording.",
              error_code: job.error_code || "TRANSCRIPTION_FAILED",
              retryable: Boolean(job.retryable),
              error_help: Array.isArray(job.error_help) ? job.error_help : []
            });
            return;
          }

          if (job.status === "done") {
            // Handle silence / music-only recordings honestly (no fake cards!)
            if (job.speech_detected === false) {
              store.upsert({
                ...updated,
                status: "no_speech",
                progress: 100,
                summary: "No speech was detected in this recording (music, noise, or silence). No WhipScribe credit was charged.",
                segments: [],
                cards: [],
                quiz: []
              });
              return;
            }

            store.upsert({ ...updated, status: "synthesizing", progress: 92 });

            // 1. Fetch transcript JSON (works even on locked preview for the free opening!)
            let transcript = null;
            try {
              transcript = await whip.getTranscript(lec.job_id, { format: "json", claimToken: lec.claim_token });
            } catch (err) {
              store.upsert({
                ...updated,
                status: "failed",
                error: err.message,
                error_code: err.code || "RESULT_FETCH_FAILED",
                retryable: true
              });
              return;
            }

            // 2. Fetch WhipScribe /insights (optional if locked or 409 NO_SPEECH)
            let insights = null;
            try {
              insights = await whip.getInsights(lec.job_id, { claimToken: lec.claim_token });
            } catch (_) {
              insights = null;
            }

            // 3. Fetch short-lived playback URL (optional if audio expired 410)
            let playback = null;
            try {
              playback = await whip.getPlaybackUrl(lec.job_id, { claimToken: lec.claim_token });
            } catch (_) {
              playback = null;
            }

            // 4. Synthesize strictly timestamp-grounded Concept Cards + Weak-Spot Quiz
            const pack = await generateStudyPack({
              title: updated.title,
              transcript,
              insights
            });

            store.upsert({
              ...updated,
              status: "ready",
              progress: 100,
              duration_sec: Number(transcript.duration || updated.duration_sec || 0),
              language: transcript.language || updated.language || "en",
              preview: transcript.preview || updated.preview || null,
              playback_url: playback?.resolved_url || null,
              playback_expires_at: playback ? Date.now() + Number(playback.expires_in || 3600) * 1000 : null,
              segments: Array.isArray(transcript.segments) ? transcript.segments : [],
              summary: pack.summary,
              topics: pack.topics,
              cards: pack.cards,
              quiz: pack.quiz,
              engine: pack.engine,
              insights_raw: insights?.insights || null
            });
            return;
          }

          store.upsert({
            ...updated,
            status: job.status === "queued" ? "queued" : "processing"
          });
        }

        await new Promise((r) => setTimeout(r, 3200));
      }
    } finally {
      activePolls.delete(lectureId);
    }
  }

  // Resume any in-flight jobs that were interrupted by a server restart
  for (const lec of store.list()) {
    if (lec.job_id && ["queued", "processing", "synthesizing"].includes(lec.status)) {
      syncLectureJob(lec.id);
    }
  }

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    const pathname = reqUrl.pathname;

    try {
      // 1. Built-in Streamable HTTP MCP Server (`/api/mcp`)
      if (pathname === "/api/mcp") {
        if (req.method === "OPTIONS") {
          res.writeHead(204, {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "POST, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Session-Id"
          });
          return res.end();
        }
        if (req.method !== "POST") {
          return sendJson(res, 405, { error: "Use POST for Streamable HTTP MCP JSON-RPC" });
        }
        const rpcBody = await readJsonBody(req);
        const result = handleMcpRpc(rpcBody, store);
        return sendJson(res, result.status, result.payload, { "Access-Control-Allow-Origin": "*" });
      }

      // 2. Account & WhipScribe API status
      if (pathname === "/api/status" && req.method === "GET") {
        let me = null;
        let credits = null;
        try {
          me = await whip.getMe();
          credits = await whip.getCredits();
        } catch (_) {}
        return sendJson(res, 200, {
          api_key_configured: whip.hasApiKey(),
          mode: whip.hasApiKey() ? "api_key" : "free_preview_claim_token",
          llm_engine: process.env.GROQ_API_KEY
            ? "groq-llama-3.3-70b"
            : process.env.GEMINI_API_KEY
              ? "gemini-2.5-flash"
              : "whipscribe-insights-deterministic",
          me,
          credits,
          mcp_endpoint: "/api/mcp"
        });
      }

      // 3. List all lectures
      if (pathname === "/api/lectures" && req.method === "GET") {
        const sanitized = store.list().map(({ claim_token, ...rest }) => rest);
        return sendJson(res, 200, { lectures: sanitized });
      }

      // 4. Submit a lecture URL to WhipScribe `/v1/transcribe/url`
      if (pathname === "/api/lectures/url" && req.method === "POST") {
        const body = await readJsonBody(req);
        const targetUrl = String(body.url || "").trim();
        if (!/^https?:\/\//i.test(targetUrl)) {
          throw new WhipScribeError("Please enter a valid public link starting with https://", {
            status: 400,
            code: "BAD_URL"
          });
        }

        const submitted = await whip.submitUrl({
          url: targetUrl,
          language: body.language || "auto",
          diarize: Boolean(body.diarize),
          wordTimestamps: true
        });

        // Deduplicate if WhipScribe returned an idempotent replay for an existing lecture
        const existing = store.findByJobId(submitted.job_id);
        if (existing) {
          const { claim_token, ...safeExisting } = existing;
          return sendJson(res, 200, { lecture: safeExisting, replayed: true });
        }

        const lecture = {
          id: `lec-${crypto.randomBytes(5).toString("hex")}`,
          job_id: submitted.job_id,
          claim_token: submitted.claim_token || null,
          is_sample: false,
          user_title: body.title ? String(body.title).trim() : "",
          title: body.title ? String(body.title).trim() : new URL(targetUrl).pathname.split("/").pop() || "Lecture Recording",
          source: "url",
          source_url: targetUrl,
          source_label: "Live WhipScribe API (URL)",
          status: submitted.status || "queued",
          progress: 8,
          locked: false,
          speech_detected: true,
          duration_sec: 0,
          language: body.language || "auto",
          created_at: new Date().toISOString(),
          segments: [],
          cards: [],
          quiz: []
        };

        store.upsert(lecture);
        syncLectureJob(lecture.id);
        const { claim_token, ...safeLecture } = lecture;
        return sendJson(res, 202, { lecture: safeLecture, replayed: Boolean(submitted.idempotentReplay) });
      }

      // 5. Upload a local audio/video file (raw binary upload with x-filename header -> WhipScribe `/v1/transcribe` or `/v1/uploads/init`)
      if (pathname === "/api/lectures/upload" && req.method === "POST") {
        const rawFilename = decodeURIComponent(req.headers["x-filename"] || "lecture.mp3");
        const safeFilename = path.basename(rawFilename) || "lecture.mp3";
        const contentType = req.headers["content-type"] || "audio/mpeg";
        const language = String(reqUrl.searchParams.get("language") || "auto");
        const customTitle = String(reqUrl.searchParams.get("title") || "").trim();

        const buffer = await readRawBody(req);
        if (!buffer.length) {
          throw new WhipScribeError("No audio file bytes received.", { status: 400, code: "EMPTY_FILE" });
        }

        const submitted = await whip.submitFileBuffer({
          buffer,
          filename: safeFilename,
          contentType,
          language,
          wordTimestamps: true
        });

        const existing = store.findByJobId(submitted.job_id);
        if (existing) {
          const { claim_token, ...safeExisting } = existing;
          return sendJson(res, 200, { lecture: safeExisting, replayed: true });
        }

        const lecture = {
          id: `lec-${crypto.randomBytes(5).toString("hex")}`,
          job_id: submitted.job_id,
          claim_token: submitted.claim_token || null,
          is_sample: false,
          user_title: customTitle,
          title: customTitle || safeFilename,
          source: "upload",
          source_label: "Live WhipScribe API (File Upload)",
          status: submitted.status || "queued",
          progress: 10,
          locked: false,
          speech_detected: true,
          duration_sec: 0,
          language,
          created_at: new Date().toISOString(),
          segments: [],
          cards: [],
          quiz: []
        };

        store.upsert(lecture);
        syncLectureJob(lecture.id);
        const { claim_token, ...safeLecture } = lecture;
        return sendJson(res, 202, { lecture: safeLecture, replayed: Boolean(submitted.idempotentReplay) });
      }

      // 6. Refresh a short-lived playback URL for a live WhipScribe lecture
      const audioMatch = pathname.match(/^\/api\/lectures\/([^/]+)\/audio$/);
      if (audioMatch && req.method === "GET") {
        const lec = store.get(audioMatch[1]);
        if (!lec) return sendJson(res, 404, { error: "Lecture not found" });
        if (!lec.job_id) return sendJson(res, 200, { url: null, sample: true });

        // Reuse cached URL if more than 5 minutes left
        if (lec.playback_url && lec.playback_expires_at && lec.playback_expires_at - Date.now() > 300_000) {
          return sendJson(res, 200, { url: lec.playback_url, cached: true });
        }
        const playback = await whip.getPlaybackUrl(lec.job_id, { claimToken: lec.claim_token });
        store.upsert({
          ...lec,
          playback_url: playback.resolved_url,
          playback_expires_at: Date.now() + Number(playback.expires_in || 3600) * 1000
        });
        return sendJson(res, 200, { url: playback.resolved_url, expires_in: playback.expires_in });
      }

      // 7. Delete a lecture (and optionally remove WhipScribe job if live)
      const delMatch = pathname.match(/^\/api\/lectures\/([^/]+)$/);
      if (delMatch && req.method === "DELETE") {
        const lec = store.get(delMatch[1]);
        if (!lec) return sendJson(res, 404, { error: "Lecture not found" });
        if (lec.job_id) {
          try {
            await whip.deleteJob(lec.job_id, { claimToken: lec.claim_token });
          } catch (_) {}
        }
        store.remove(lec.id);
        return sendJson(res, 204, null);
      }

      // 8. Weak-spot weighted quiz queue
      if (pathname === "/api/quiz" && req.method === "GET") {
        const lectureId = reqUrl.searchParams.get("lectureId") || null;
        const limit = Math.max(1, Math.min(20, Number(reqUrl.searchParams.get("limit") || 10)));
        const questions = buildWeightedQuizQueue(store.list(), { lectureId, limit });
        return sendJson(res, 200, { questions });
      }

      // 9. Record a quiz attempt and recompute weak-spot priority weights
      if (pathname === "/api/quiz/attempt" && req.method === "POST") {
        const body = await readJsonBody(req);
        const lec = store.get(body.lecture_id);
        if (!lec) return sendJson(res, 404, { error: "Lecture not found" });
        let updatedCard = null;
        const nextCards = (lec.cards || []).map((c) => {
          if (c.id !== body.card_id) return c;
          updatedCard = recordQuizAttempt(c, Boolean(body.correct));
          return updatedCard;
        });
        if (!updatedCard) return sendJson(res, 404, { error: "Card not found" });
        store.upsert({ ...lec, cards: nextCards });
        return sendJson(res, 200, { card: updatedCard });
      }

      // 10. Cross-lecture timestamped search
      if (pathname === "/api/search" && req.method === "GET") {
        const q = reqUrl.searchParams.get("q") || "";
        return sendJson(res, 200, { query: q, matches: store.searchQuotes(q) });
      }

      // 11. Exports (Anki TSV or Markdown Notes)
      if (pathname === "/api/export/anki" && req.method === "GET") {
        const lectureId = reqUrl.searchParams.get("lectureId") || null;
        const tsv = exportAnkiTsv(store.list(), { lectureId });
        res.writeHead(200, {
          "Content-Type": "text/tab-separated-values; charset=utf-8",
          "Content-Disposition": 'attachment; filename="lectureloop-anki-cards.tsv"'
        });
        return res.end(tsv);
      }

      const mdMatch = pathname.match(/^\/api\/export\/markdown\/([^/]+)$/);
      if (mdMatch && req.method === "GET") {
        const lec = store.get(mdMatch[1]);
        if (!lec) return sendJson(res, 404, { error: "Lecture not found" });
        const md = exportMarkdownNotes(lec);
        res.writeHead(200, {
          "Content-Type": "text/markdown; charset=utf-8",
          "Content-Disposition": `attachment; filename="${lec.id}-notes.md"`
        });
        return res.end(md);
      }

      // 12. Static Web UI assets (`public/`)
      const relPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
      const safePath = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, "");
      const fullPath = path.join(PUBLIC_DIR, safePath);
      if (fullPath.startsWith(PUBLIC_DIR) && fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
        const ext = path.extname(fullPath);
        res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
        return fs.createReadStream(fullPath).pipe(res);
      }

      return sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      if (err instanceof WhipScribeError) {
        return sendJson(res, err.status || 500, {
          error: err.message,
          code: err.code,
          details: err.details || null
        });
      }
      return sendJson(res, 500, { error: err?.message || "Unexpected server error", code: "INTERNAL_ERROR" });
    }
  });

  return { server, store, whip, syncLectureJob };
}

// Start HTTP listener when run directly (`node server.mjs`)
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3456);
  const { server } = createLectureLoopServer();
  server.listen(port, "127.0.0.1", () => {
    console.log(`LectureLoop running at http://127.0.0.1:${port}`);
    console.log(`MCP endpoint ready at http://127.0.0.1:${port}/api/mcp`);
  });
}
