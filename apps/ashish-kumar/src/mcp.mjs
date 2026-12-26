/**
 * Built-in Stateless Streamable HTTP MCP Server (`/api/mcp`) for LectureLoop.
 * Connects Claude, Cursor, or any MCP client straight to the student's transcribed
 * lecture vault and weak-spot revision queue (built on WhipScribe transcripts).
 */
import {
  buildWeightedQuizQueue,
  computeMasteryPercent,
  computeWeakSpotWeight,
  exportAnkiTsv,
  formatTimestamp
} from "./mastery.mjs";

const PROTOCOL_VERSION = "2025-03-26";

export const MCP_TOOLS = [
  {
    name: "list_lectures",
    description: "List all transcribed lectures in LectureLoop with status, WhipScribe job IDs, concept counts, and weak-spot summary.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, idempotentHint: true }
  },
  {
    name: "search_lecture_quotes",
    description: "Search across every transcribed lecture for a concept, formula, or keyword and return verbatim timestamped quotes.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Word or phrase to search inside lecture transcripts (e.g. 'Jacobian', 'Nyquist')." }
      },
      required: ["query"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, idempotentHint: true }
  },
  {
    name: "get_weak_spots",
    description: "Return the student's weakest concepts ranked by mastery priority across all lectures, with exact audio timestamps to replay.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 20, description: "Max weak concepts to return (default 5)." }
      },
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, idempotentHint: true }
  },
  {
    name: "export_anki_tsv",
    description: "Generate Anki-importable TSV flashcards grounded to exact lecture timestamps.",
    inputSchema: {
      type: "object",
      properties: {
        lecture_id: { type: "string", description: "Optional specific lecture ID; omit to export all lectures." }
      },
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, idempotentHint: true }
  }
];

function jsonRpcResult(id, result) {
  return { jsonrpc: "2.0", id, result };
}

function jsonRpcError(id, code, message) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

export function handleMcpRpc(body, store) {
  if (!body || body.jsonrpc !== "2.0" || !body.method) {
    return { status: 400, payload: jsonRpcError(body?.id ?? null, -32600, "Invalid JSON-RPC 2.0 request") };
  }

  const { id, method, params = {} } = body;

  if (method === "notifications/initialized") {
    return { status: 202, payload: null };
  }

  if (method === "initialize") {
    return {
      status: 200,
      payload: jsonRpcResult(id, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: "lectureloop-mcp", version: "1.0.0" }
      })
    };
  }

  if (method === "tools/list") {
    return { status: 200, payload: jsonRpcResult(id, { tools: MCP_TOOLS }) };
  }

  if (method === "tools/call") {
    const toolName = params.name;
    const args = params.arguments || {};

    if (toolName === "list_lectures") {
      const items = store.list().map((lec) => ({
        id: lec.id,
        title: lec.title,
        status: lec.status,
        is_sample: Boolean(lec.is_sample),
        whipscribe_job_id: lec.job_id,
        duration: formatTimestamp(lec.duration_sec),
        cards_count: (lec.cards || []).length,
        topics: lec.topics || []
      }));
      return {
        status: 200,
        payload: jsonRpcResult(id, {
          content: [{ type: "text", text: JSON.stringify({ count: items.length, lectures: items }, null, 2) }]
        })
      };
    }

    if (toolName === "search_lecture_quotes") {
      const query = String(args.query || "").trim();
      if (!query) {
        return { status: 200, payload: jsonRpcResult(id, { isError: true, content: [{ type: "text", text: "Missing required 'query' string." }] }) };
      }
      const matches = store.searchQuotes(query).map((m) => ({
        lecture: m.lecture_title,
        timestamp: formatTimestamp(m.start_sec),
        start_sec: m.start_sec,
        whipscribe_job_id: m.job_id,
        quote: m.text
      }));
      return {
        status: 200,
        payload: jsonRpcResult(id, {
          content: [{ type: "text", text: JSON.stringify({ query, total_matches: matches.length, matches }, null, 2) }]
        })
      };
    }

    if (toolName === "get_weak_spots") {
      const limit = Math.max(1, Math.min(20, Number(args.limit) || 5));
      const cards = [];
      for (const lec of store.list()) {
        if (lec.status !== "ready") continue;
        for (const c of lec.cards || []) {
          cards.push({
            lecture: lec.title,
            concept: c.title,
            topic: c.topic,
            timestamp: formatTimestamp(c.start_sec),
            start_sec: c.start_sec,
            mastery_pct: computeMasteryPercent(c),
            attempts: c.attempts || 0,
            priority_weight: computeWeakSpotWeight(c),
            quote: c.quote
          });
        }
      }
      cards.sort((a, b) => b.priority_weight - a.priority_weight);
      const nextQuiz = buildWeightedQuizQueue(store.list(), { limit: 3 }).map((q) => ({
        prompt: q.prompt,
        topic: q.topic,
        timestamp: formatTimestamp(q.start_sec)
      }));
      return {
        status: 200,
        payload: jsonRpcResult(id, {
          content: [{ type: "text", text: JSON.stringify({ weak_spots: cards.slice(0, limit), suggested_drill: nextQuiz }, null, 2) }]
        })
      };
    }

    if (toolName === "export_anki_tsv") {
      const tsv = exportAnkiTsv(store.list(), { lectureId: args.lecture_id || null });
      return {
        status: 200,
        payload: jsonRpcResult(id, {
          content: [{ type: "text", text: tsv }]
        })
      };
    }

    return { status: 200, payload: jsonRpcError(id, -32601, `Unknown tool: ${toolName}`) };
  }

  return { status: 200, payload: jsonRpcError(id, -32601, `Method not found: ${method}`) };
}
