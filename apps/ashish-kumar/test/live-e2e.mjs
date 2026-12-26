#!/usr/bin/env node
/**
 * Real End-to-End Live Smoke Test against production https://whipscribe.com/api/v1
 * Proves the complete LectureLoop pipeline works from URL -> WhipScribe API ->
 * transcript + insights + audio/url -> timestamped Concept Cards -> Weak-Spot Quiz ->
 * Anki TSV -> Streamable HTTP MCP search.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createLectureLoopServer } from "../server.mjs";
import { LectureStore } from "../src/store.mjs";

const tmpStore = path.join(os.tmpdir(), `lectureloop-e2e-${Date.now()}.json`);
const store = new LectureStore(tmpStore);
const { server } = createLectureLoopServer({ store });

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;

try {
  console.log(`1) Checking /api/status on ${base}...`);
  const statusRes = await fetch(`${base}/api/status`);
  const statusData = await statusRes.json();
  assert.equal(statusRes.status, 200);
  console.log("   Mode:", statusData.mode, "| WhipScribe tier:", statusData.me?.tier);

  console.log("2) Submitting real public audio URL to live WhipScribe API...");
  const subRes = await fetch(`${base}/api/lectures/url`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url: "https://www.archive.org/download/testmp3testfile/mpthreetest.mp3",
      title: "Live WhipScribe E2E Audio Clip"
    })
  });
  const subData = await subRes.json();
  assert.ok(subRes.status === 202 || subRes.status === 200, `Unexpected status ${subRes.status}: ${JSON.stringify(subData)}`);
  const lecId = subData.lecture.id;
  console.log("   Submitted job_id:", subData.lecture.job_id);

  console.log("3) Polling LectureLoop until WhipScribe finishes + cards synthesize...");
  let finished = null;
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const listRes = await fetch(`${base}/api/lectures`);
    const listData = await listRes.json();
    const lec = listData.lectures.find((l) => l.id === lecId);
    console.log(`   Poll ${i + 1}: status=${lec?.status} progress=${lec?.progress}%`);
    if (lec && lec.status === "ready") {
      finished = lec;
      break;
    }
    if (lec && lec.status === "failed") {
      throw new Error(`WhipScribe job failed: ${lec.error}`);
    }
  }
  assert.ok(finished, "Timed out waiting for WhipScribe job to finish");
  assert.ok(finished.segments.length >= 1, "Expected real WhipScribe transcript segments");
  assert.ok(finished.cards.length >= 1, "Expected synthesized Concept Cards");
  assert.ok(finished.quiz.length >= 1, "Expected synthesized Quiz questions");
  assert.ok(finished.playback_url, "Expected real /audio/url playback link");
  console.log(`   Ready! ${finished.segments.length} segments, ${finished.cards.length} cards, engine=${finished.engine}`);

  console.log("4) Verifying Anki TSV export...");
  const ankiRes = await fetch(`${base}/api/export/anki?lectureId=${encodeURIComponent(lecId)}`);
  const ankiText = await ankiRes.text();
  assert.equal(ankiRes.status, 200);
  assert.ok(ankiText.includes("#separator:tab"));

  console.log("5) Verifying Streamable HTTP MCP search_lecture_quotes on live transcript...");
  const mcpRes = await fetch(`${base}/api/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 99,
      method: "tools/call",
      params: { name: "search_lecture_quotes", arguments: { query: "MP3" } }
    })
  });
  const mcpData = await mcpRes.json();
  const parsed = JSON.parse(mcpData.result.content[0].text);
  assert.ok(parsed.total_matches >= 1, "Expected live transcript match via MCP");
  console.log(`   MCP found ${parsed.total_matches} live match(es) at ${parsed.matches[0].timestamp}`);

  console.log("LIVE E2E PASSED 100%!");
} finally {
  server.close();
  fs.rmSync(tmpStore, { force: true });
}
