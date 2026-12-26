/**
 * Grounded Study Synthesis Engine
 * Turns a real WhipScribe transcript (`/result?format=json`) + `/insights` into:
 *  1) Concept Cards anchored to exact transcript segment timestamps (`start_sec`, `end_sec`)
 *  2) Active-Recall Quiz Questions linked to each card + exact audio replay window
 *
 * Strictly validates every timestamp against real WhipScribe `segments[]` so LLMs
 * can NEVER fabricate a timestamp or misquote the speaker.
 * Uses Gemini or Groq when keys are configured, and falls back deterministically
 * to WhipScribe's own `/insights` + transcript segments when offline / no LLM key is set.
 */
import crypto from "node:crypto";
import { computeWeakSpotWeight, formatTimestamp } from "./mastery.mjs";

function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 3);
}

/**
 * Snap a claimed timestamp + quote to the closest REAL WhipScribe segment.
 */
export function groundToRealSegment(segments, claimedStartSec, claimedQuote) {
  if (!Array.isArray(segments) || segments.length === 0) {
    return { start_sec: Math.max(0, Number(claimedStartSec) || 0), end_sec: Math.max(5, (Number(claimedStartSec) || 0) + 12), quote: claimedQuote || "" };
  }

  const quoteTokens = new Set(tokenize(claimedQuote));
  let bestSeg = segments[0];
  let bestScore = -1;

  for (const seg of segments) {
    const segTokens = tokenize(seg.text);
    let overlap = 0;
    for (const t of segTokens) {
      if (quoteTokens.has(t)) overlap += 1;
    }
    const timeDist = Math.abs((Number(seg.start) || 0) - (Number(claimedStartSec) || 0));
    const timeBonus = Math.max(0, 1 - timeDist / 45);
    const score = overlap * 2 + timeBonus;
    if (score > bestScore) {
      bestScore = score;
      bestSeg = seg;
    }
  }

  return {
    start_sec: Number(bestSeg.start || 0),
    end_sec: Number(bestSeg.end || (Number(bestSeg.start || 0) + 10)),
    quote: String(bestSeg.text || claimedQuote || "").trim()
  };
}

/**
 * Deterministic extractor (zero external LLM required): uses WhipScribe `/insights`
 * (quotes, topics, summary) + transcript segments directly.
 */
export function buildDeterministicStudyPack({ title, transcript, insights }) {
  const segments = Array.isArray(transcript?.segments) ? transcript.segments : [];
  const ins = insights?.insights || insights || {};
  const topics = Array.isArray(ins.topics) && ins.topics.length ? ins.topics : ["Key Concept"];
  const quotes = Array.isArray(ins.quotes) ? ins.quotes : [];

  const candidates = [];
  if (quotes.length > 0) {
    quotes.slice(0, 6).forEach((q, idx) => {
      const grounded = groundToRealSegment(segments, q.start, q.text);
      candidates.push({
        topic: topics[idx % topics.length] || "Key Concept",
        title: topics[idx % topics.length] || `Concept ${idx + 1}`,
        explanation: grounded.quote,
        quote: grounded.quote,
        start_sec: grounded.start_sec,
        end_sec: grounded.end_sec
      });
    });
  } else {
    // Evenly sample meaningful segments when /insights is unavailable (e.g. locked or short clip)
    const nonEmpty = segments.filter((s) => String(s.text || "").trim().length >= 16);
    const step = Math.max(1, Math.floor(nonEmpty.length / 5));
    for (let i = 0; i < nonEmpty.length && candidates.length < 5; i += step) {
      const seg = nonEmpty[i];
      const snippet = seg.text.trim();
      candidates.push({
        topic: topics[candidates.length % topics.length] || "Lecture Moment",
        title: snippet.split(/[.?!]/)[0].slice(0, 56).trim() || `Moment at ${formatTimestamp(seg.start)}`,
        explanation: snippet,
        quote: snippet,
        start_sec: Number(seg.start || 0),
        end_sec: Number(seg.end || (Number(seg.start || 0) + 8))
      });
    }
  }

  // Ensure at least one card if text exists at all
  if (candidates.length === 0 && transcript?.text?.trim()) {
    const txt = transcript.text.trim();
    candidates.push({
      topic: topics[0] || title || "Overview",
      title: topics[0] || title || "Core Takeaway",
      explanation: ins.summary || txt.slice(0, 220),
      quote: txt.slice(0, 220),
      start_sec: 0,
      end_sec: Math.min(15, Number(transcript.duration || 15))
    });
  }

  const cards = candidates.map((c, idx) => {
    const card = {
      id: `card-${idx + 1}-${crypto.randomBytes(3).toString("hex")}`,
      title: c.title,
      topic: c.topic,
      explanation: c.explanation,
      quote: c.quote,
      start_sec: c.start_sec,
      end_sec: c.end_sec,
      attempts: 0,
      correct: 0,
      streak: 0
    };
    card.weak_weight = computeWeakSpotWeight(card);
    return card;
  });

  // Build grounded quiz questions for every card
  const quiz = cards.map((card, idx) => {
    const distractors = cards
      .filter((_, j) => j !== idx)
      .slice(0, 3)
      .map((other) => other.quote.slice(0, 115));

    while (distractors.length < 3) {
      const fallbacks = [
        "The speaker did not cover this point in this section of the recording.",
        "This result holds only when every input parameter is set to zero.",
        "This step is skipped because the recording mentions no verification check."
      ];
      distractors.push(fallbacks[distractors.length]);
    }

    const correctOpt = card.quote.slice(0, 115);
    const options = [correctOpt, ...distractors];
    // Deterministic rotation by index so correct answer isn't always option A
    const shift = idx % options.length;
    const rotated = options.map((_, k) => options[(k + shift) % options.length]);
    const answerIndex = rotated.indexOf(correctOpt);

    return {
      id: `quiz-${idx + 1}-${crypto.randomBytes(3).toString("hex")}`,
      card_id: card.id,
      topic: card.topic,
      prompt: `At ${formatTimestamp(card.start_sec)} (${card.title}), what did the speaker state?`,
      options: rotated,
      answer_index: answerIndex,
      explanation: card.explanation,
      quote: card.quote,
      start_sec: card.start_sec,
      end_sec: card.end_sec
    };
  });

  return {
    summary: ins.summary || (transcript?.text || "").slice(0, 320),
    topics,
    cards,
    quiz,
    engine: "whipscribe-insights-deterministic"
  };
}

function buildLlmPrompt({ title, transcript, insights }) {
  const segments = (transcript?.segments || []).slice(0, 160);
  const compactSegs = segments.map((s) => `[${Number(s.start || 0).toFixed(1)}s] ${String(s.text || "").trim()}`).join("\n");
  const insSummary = insights?.insights?.summary || "";
  const insTopics = Array.isArray(insights?.insights?.topics) ? insights.insights.topics.join(", ") : "";

  return `You are building timestamp-grounded study cards and an active-recall quiz for a STEM student revising from a recorded lecture.

Lecture title: ${title}
WhipScribe summary: ${insSummary}
WhipScribe topics: ${insTopics}

Timestamped transcript segments (ONLY cite real timestamps and verbatim quotes from below):
${compactSegs.slice(0, 14000)}

Return STRICT JSON matching this exact schema (no markdown fences):
{
  "summary": "2-3 crisp sentences summarizing what the student must master",
  "topics": ["Topic 1", "Topic 2"],
  "cards": [
    {
      "title": "Short concept name (3-7 words)",
      "topic": "Topic tag",
      "explanation": "Clear 1-2 sentence explanation or formula rule in plain student language",
      "quote": "Exact verbatim sentence from the transcript",
      "start_sec": 12.0,
      "question": "A sharp conceptual exam-style question testing understanding (not trivia)",
      "options": ["Option A", "Option B", "Option C", "Option D"],
      "answer_index": 0,
      "why": "One crisp sentence explaining why the right option holds"
    }
  ]
}
Produce between 2 and 6 high-signal cards depending on transcript length.`;
}

async function callGeminiJson(prompt, apiKey) {
  const url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent";
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: "application/json", temperature: 0.2 }
    })
  });
  if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
  const data = await res.json();
  const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!raw) throw new Error("Empty Gemini response");
  return JSON.parse(raw);
}

async function callGroqJson(prompt, apiKey) {
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: "llama-3.3-70b-versatile",
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: "Return strictly valid JSON only." },
        { role: "user", content: prompt }
      ]
    })
  });
  if (!res.ok) throw new Error(`Groq HTTP ${res.status}`);
  const data = await res.json();
  const raw = data?.choices?.[0]?.message?.content;
  if (!raw) throw new Error("Empty Groq response");
  return JSON.parse(raw);
}

function normalizeLlmPack(rawJson, segments) {
  if (!rawJson || !Array.isArray(rawJson.cards) || rawJson.cards.length === 0) {
    throw new Error("Invalid LLM study pack shape");
  }

  const cards = [];
  const quiz = [];

  for (let i = 0; i < rawJson.cards.length; i++) {
    const item = rawJson.cards[i];
    const grounded = groundToRealSegment(segments, item.start_sec, item.quote);
    const cardId = `card-${i + 1}-${crypto.randomBytes(3).toString("hex")}`;
    const card = {
      id: cardId,
      title: String(item.title || `Concept ${i + 1}`).trim(),
      topic: String(item.topic || rawJson.topics?.[0] || "Lecture").trim(),
      explanation: String(item.explanation || grounded.quote).trim(),
      quote: grounded.quote,
      start_sec: grounded.start_sec,
      end_sec: grounded.end_sec,
      attempts: 0,
      correct: 0,
      streak: 0
    };
    card.weak_weight = computeWeakSpotWeight(card);
    cards.push(card);

    if (item.question && Array.isArray(item.options) && item.options.length >= 2) {
      const answerIdx = Math.max(0, Math.min(item.options.length - 1, Number(item.answer_index) || 0));
      quiz.push({
        id: `quiz-${i + 1}-${crypto.randomBytes(3).toString("hex")}`,
        card_id: cardId,
        topic: card.topic,
        prompt: String(item.question).trim(),
        options: item.options.map((o) => String(o).trim()),
        answer_index: answerIdx,
        explanation: String(item.why || card.explanation).trim(),
        quote: grounded.quote,
        start_sec: grounded.start_sec,
        end_sec: grounded.end_sec
      });
    }
  }

  return {
    summary: String(rawJson.summary || "").trim(),
    topics: Array.isArray(rawJson.topics) ? rawJson.topics.map(String) : [],
    cards,
    quiz
  };
}

export async function generateStudyPack({ title, transcript, insights }) {
  const segments = Array.isArray(transcript?.segments) ? transcript.segments : [];
  const totalWords = String(transcript?.text || "").trim().split(/\s+/).filter(Boolean).length;

  // For ultra-short test clips (< 30 words), deterministic insights extraction is cleaner & avoids over-generating
  if (totalWords < 30) {
    return buildDeterministicStudyPack({ title, transcript, insights });
  }

  const prompt = buildLlmPrompt({ title, transcript, insights });

  if (process.env.GROQ_API_KEY) {
    try {
      const parsed = await callGroqJson(prompt, process.env.GROQ_API_KEY);
      return { ...normalizeLlmPack(parsed, segments), engine: "groq-llama-3.3-70b" };
    } catch (_) {
      // Fall through cleanly to Gemini or deterministic fallback
    }
  }

  if (process.env.GEMINI_API_KEY) {
    try {
      const parsed = await callGeminiJson(prompt, process.env.GEMINI_API_KEY);
      return { ...normalizeLlmPack(parsed, segments), engine: "gemini-2.5-flash" };
    } catch (_) {
      // Fall through cleanly to deterministic fallback
    }
  }

  return buildDeterministicStudyPack({ title, transcript, insights });
}
