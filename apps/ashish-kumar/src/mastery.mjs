/**
 * Weak-spot mastery weighting + Anki TSV / Obsidian Markdown export utilities.
 */

export function formatTimestamp(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

/**
 * Compute priority weight for a concept card based on attempts, accuracy, and misses.
 * Higher weight = weaker concept = surfaced earlier and more frequently in weekly quizzes.
 */
export function computeWeakSpotWeight(card) {
  const attempts = Number(card.attempts || 0);
  const correct = Number(card.correct || 0);
  const streak = Number(card.streak || 0);

  if (attempts === 0) {
    // Untested concepts sit in the middle (priority 1.4) so missed items still jump ahead of them
    return 1.4;
  }
  const mastery = correct / attempts; // 0..1
  const rawWeight = 1 / (mastery + 0.25) + (streak === 0 ? 0.6 : 0);
  return Number(rawWeight.toFixed(3));
}

export function computeMasteryPercent(card) {
  const attempts = Number(card.attempts || 0);
  if (attempts === 0) return null;
  return Math.round((Number(card.correct || 0) / attempts) * 100);
}

export function recordQuizAttempt(card, isCorrect) {
  const attempts = Number(card.attempts || 0) + 1;
  const correct = Number(card.correct || 0) + (isCorrect ? 1 : 0);
  const streak = isCorrect ? Number(card.streak || 0) + 1 : 0;
  const updated = {
    ...card,
    attempts,
    correct,
    streak,
    last_reviewed_at: new Date().toISOString()
  };
  updated.weak_weight = computeWeakSpotWeight(updated);
  updated.mastery_pct = computeMasteryPercent(updated);
  return updated;
}

/**
 * Build a weak-spot-weighted quiz queue across one lecture or the entire term.
 * Missed / low-mastery cards appear first; untested cards next; mastered cards last.
 */
export function buildWeightedQuizQueue(lectures, { lectureId = null, limit = 8 } = {}) {
  const pool = [];
  for (const lec of lectures) {
    if (lectureId && lec.id !== lectureId) continue;
    if (lec.status !== "ready" || !Array.isArray(lec.quiz)) continue;
    const cardMap = new Map((lec.cards || []).map((c) => [c.id, c]));

    for (const q of lec.quiz) {
      const card = cardMap.get(q.card_id) || {};
      const weight = computeWeakSpotWeight(card);
      pool.push({
        ...q,
        lecture_id: lec.id,
        lecture_title: lec.title,
        job_id: lec.job_id,
        weak_weight: weight,
        mastery_pct: computeMasteryPercent(card),
        attempts: Number(card.attempts || 0),
        correct: Number(card.correct || 0)
      });
    }
  }

  pool.sort((a, b) => {
    if (b.weak_weight !== a.weak_weight) return b.weak_weight - a.weak_weight;
    return a.start_sec - b.start_sec;
  });

  return pool.slice(0, limit);
}

function cleanTsvField(str) {
  return String(str || "")
    .replace(/\t/g, " ")
    .replace(/\r?\n/g, "<br>")
    .trim();
}

/**
 * Export timestamp-grounded concept cards as Anki-importable TSV (`Front\tBack\tTags`).
 */
export function exportAnkiTsv(lectures, { lectureId = null } = {}) {
  const rows = ["#separator:tab", "#html:true", "#columns:Front\tBack\tTags"];
  for (const lec of lectures) {
    if (lectureId && lec.id !== lectureId) continue;
    if (lec.status !== "ready" || !Array.isArray(lec.cards)) continue;
    const slug = lec.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "");

    for (const card of lec.cards) {
      const ts = formatTimestamp(card.start_sec);
      const front = `${card.title} (${lec.title} @ ${ts})`;
      const back = `${card.explanation}<br><br><em>“${card.quote}”</em><br><small>Timestamp: ${ts} · Topic: ${card.topic || "Lecture"}</small>`;
      const tagTopic = String(card.topic || "general")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_");
      const tags = `lectureloop ${slug} ${tagTopic}`;
      rows.push(`${cleanTsvField(front)}\t${cleanTsvField(back)}\t${cleanTsvField(tags)}`);
    }
  }
  return rows.join("\n") + "\n";
}

/**
 * Export timestamped study notes in Obsidian/Markdown format.
 */
export function exportMarkdownNotes(lecture) {
  const lines = [
    `# ${lecture.title}`,
    "",
    `- **Source:** ${lecture.source_label || lecture.source || "WhipScribe"}`,
    `- **Duration:** ${formatTimestamp(lecture.duration_sec)}`,
    `- **Language:** ${lecture.language || "auto"}`,
    lecture.job_id ? `- **WhipScribe Job ID:** \`${lecture.job_id}\`` : "",
    "",
    "## Summary",
    lecture.summary || "_No summary generated._",
    "",
    "## Concept Cards (Timestamped)",
    ""
  ].filter((x) => x !== null);

  for (const card of lecture.cards || []) {
    const ts = formatTimestamp(card.start_sec);
    const mastery = card.attempts ? `${computeMasteryPercent(card)}% mastery (${card.correct}/${card.attempts})` : "Untested";
    lines.push(`### ${card.title} \`[${ts}]\``);
    lines.push(`- **Takeaway:** ${card.explanation}`);
    lines.push(`- **Verbatim quote (${ts}):** > “${card.quote}”`);
    lines.push(`- **Status:** ${mastery}`);
    lines.push("");
  }

  return lines.join("\n");
}
