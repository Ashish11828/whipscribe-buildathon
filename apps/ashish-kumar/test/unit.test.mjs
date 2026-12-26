import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  buildWeightedQuizQueue,
  computeMasteryPercent,
  computeWeakSpotWeight,
  exportAnkiTsv,
  exportMarkdownNotes,
  formatTimestamp,
  recordQuizAttempt
} from "../src/mastery.mjs";
import { handleMcpRpc } from "../src/mcp.mjs";
import { LectureStore } from "../src/store.mjs";
import { buildDeterministicStudyPack, groundToRealSegment } from "../src/study-engine.mjs";
import { resolvePlaybackUrl, sanitizeIdempotencyKey } from "../src/whipscribe.mjs";

test("sanitizeIdempotencyKey enforces WhipScribe allowed charset and 255-char max", () => {
  const dirty = "lecture #4 (Nyquist!) " + "a".repeat(300);
  const clean = sanitizeIdempotencyKey(dirty);
  assert.ok(clean.length <= 255);
  assert.match(clean, /^[A-Za-z0-9_.:/-]+$/);
});

test("resolvePlaybackUrl handles both direct and signed WhipScribe storage modes", () => {
  const direct = resolvePlaybackUrl({ url: "https://audio.example.com/file.mp3", storage: "direct" });
  assert.equal(direct, "https://audio.example.com/file.mp3");

  const signed = resolvePlaybackUrl(
    { url: "/v1/jobs/123/audio?token=abc", storage: "signed" },
    "https://whipscribe.com/api/v1"
  );
  assert.equal(signed, "https://whipscribe.com/api/v1/jobs/123/audio?token=abc");
});

test("weak-spot weighting prioritizes missed concepts ahead of untested and mastered ones", () => {
  const missed = recordQuizAttempt(recordQuizAttempt({ id: "c1", attempts: 0, correct: 0, streak: 0 }, false), false);
  const untested = { id: "c2", attempts: 0, correct: 0, streak: 0 };
  const mastered = recordQuizAttempt(recordQuizAttempt({ id: "c3", attempts: 0, correct: 0, streak: 0 }, true), true);

  assert.equal(computeMasteryPercent(missed), 0);
  assert.equal(computeMasteryPercent(untested), null);
  assert.equal(computeMasteryPercent(mastered), 100);

  assert.ok(computeWeakSpotWeight(missed) > computeWeakSpotWeight(untested));
  assert.ok(computeWeakSpotWeight(untested) > computeWeakSpotWeight(mastered));
});

test("groundToRealSegment snaps noisy LLM timestamps strictly onto real WhipScribe segments", () => {
  const segments = [
    { start: 0.0, end: 10.0, text: "Welcome to Week 4 robotics revision." },
    { start: 14.0, end: 29.0, text: "Whenever the determinant of the geometric Jacobian drops to zero, rank drops." }
  ];
  const snapped = groundToRealSegment(segments, 40.0, "determinant of the geometric Jacobian drops to zero");
  assert.equal(snapped.start_sec, 14.0);
  assert.equal(snapped.end_sec, 29.0);
});

test("deterministic study pack builds grounded cards & quiz when no external LLM key is set", () => {
  const pack = buildDeterministicStudyPack({
    title: "mpthreetest",
    transcript: {
      text: "Okay, we are trying this for a second time to test the ability to upload an MP3 file. Hopefully this will work.",
      duration: 12.4,
      segments: [
        { start: 0.0, end: 10.0, text: "Okay, we are trying this for a second time to test the ability to upload an MP3 file." },
        { start: 10.0, end: 12.0, text: "Hopefully this will work." }
      ]
    },
    insights: {
      insights: {
        summary: "A single speaker retries an MP3 upload test.",
        topics: ["MP3 upload test"],
        quotes: [
          { start: 0.0, text: "Okay, we are trying this for a second time to test the ability to upload an MP3 file." },
          { start: 10.0, text: "Hopefully this will work." }
        ]
      }
    }
  });

  assert.equal(pack.cards.length, 2);
  assert.equal(pack.quiz.length, 2);
  assert.equal(pack.cards[0].start_sec, 0.0);
  assert.equal(pack.cards[1].start_sec, 10.0);
});

test("Anki TSV & Markdown exports preserve timestamps and escape tabs/newlines safely", () => {
  const tmpStore = path.join(os.tmpdir(), `ll-test-${Date.now()}.json`);
  const store = new LectureStore(tmpStore);
  const tsv = exportAnkiTsv(store.list());
  assert.ok(tsv.includes("#separator:tab"));
  assert.ok(tsv.includes("Jacobian Singularity Condition"));
  assert.ok(tsv.includes("0:14"));

  const md = exportMarkdownNotes(store.list()[0]);
  assert.ok(md.includes("## Concept Cards (Timestamped)"));
  assert.ok(md.includes("[1:32]"));
  fs.rmSync(tmpStore, { force: true });
});

test("MCP JSON-RPC server supports initialize, tools/list, search_lecture_quotes, and get_weak_spots", () => {
  const tmpStore = path.join(os.tmpdir(), `ll-mcp-${Date.now()}.json`);
  const store = new LectureStore(tmpStore);

  const init = handleMcpRpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }, store);
  assert.equal(init.status, 200);
  assert.equal(init.payload.result.serverInfo.name, "lectureloop-mcp");

  const tools = handleMcpRpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }, store);
  assert.equal(tools.payload.result.tools.length, 4);

  const search = handleMcpRpc(
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "search_lecture_quotes", arguments: { query: "Nyquist" } } },
    store
  );
  const searchData = JSON.parse(search.payload.result.content[0].text);
  assert.ok(searchData.total_matches >= 1);
  assert.equal(formatTimestamp(searchData.matches[0].start_sec), "1:04");

  const weak = handleMcpRpc(
    { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "get_weak_spots", arguments: { limit: 2 } } },
    store
  );
  const weakData = JSON.parse(weak.payload.result.content[0].text);
  assert.equal(weakData.weak_spots[0].concept, "Nyquist Stability & Right-Half-Plane Poles");

  const queue = buildWeightedQuizQueue(store.list());
  assert.equal(queue[0].card_id, "card-demo-3");

  fs.rmSync(tmpStore, { force: true });
});
