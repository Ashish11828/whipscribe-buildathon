/**
 * WhipScribe Public API v1 client — grounded strictly in https://whipscribe.com/openapi.json
 * and verified against live production responses.
 *
 * Key real-world behaviors handled explicitly:
 * - Works BOTH with `X-API-Key` (full unlocked account + /credits + /jobs list)
 *   AND without a key via `X-Claim-Token` (live free preview per recording).
 * - Sanitizes `Idempotency-Key` to `[A-Za-z0-9_.:/-]` max 255 chars (avoids 400 BAD_IDEMPOTENCY_KEY).
 * - Uses direct upload (`/v1/uploads/init` -> PUT -> `/v1/uploads/{id}/commit`) for files > 15 MB.
 * - Handles `ETag` / `If-None-Match` (304 Not Modified) during polling.
 * - Normalizes `/audio/url` for BOTH `storage: "direct"` and `storage: "signed"`.
 * - Respects `429 RATE_LIMITED` / `CONCURRENCY_LIMIT` `Retry-After` and surfaces structured `code`,
 *   `retryable`, `error_help`, `locked`, `unlock_url`, and `speech_detected`.
 */
import crypto from "node:crypto";

const DEFAULT_BASE = "https://whipscribe.com/api/v1";
const DIRECT_UPLOAD_THRESHOLD_BYTES = 15 * 1024 * 1024;

export function sanitizeIdempotencyKey(raw) {
  const cleaned = String(raw || "")
    .replace(/[^A-Za-z0-9_.:/-]/g, "-")
    .slice(0, 255);
  return cleaned || `ll-${crypto.randomUUID()}`;
}

export function makeIdempotencyKey(prefix, payload) {
  const hash = crypto.createHash("sha256").update(payload).digest("hex").slice(0, 32);
  return sanitizeIdempotencyKey(`${prefix}-${hash}`);
}

export function resolvePlaybackUrl(playbackPayload, apiBase = DEFAULT_BASE) {
  if (!playbackPayload || !playbackPayload.url) return null;
  if (playbackPayload.storage === "signed" && playbackPayload.url.startsWith("/")) {
    // OpenAPI spec: prefix signed relative `/v1/jobs/...` path with API origin + `/api`
    const originBase = apiBase.replace(/\/v1\/?$/, "");
    return `${originBase}${playbackPayload.url}`;
  }
  return playbackPayload.url;
}

export class WhipScribeError extends Error {
  constructor(message, { status = 500, code = "UNKNOWN_ERROR", details = null } = {}) {
    super(message);
    this.name = "WhipScribeError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export class WhipScribeClient {
  constructor({ apiKey = process.env.WHIPSCRIBE_API_KEY || "", apiBase = process.env.WHIPSCRIBE_API_BASE || DEFAULT_BASE } = {}) {
    this.apiKey = apiKey.trim();
    this.apiBase = apiBase.replace(/\/+$/, "");
  }

  hasApiKey() {
    return Boolean(this.apiKey);
  }

  buildHeaders({ claimToken = null, idempotencyKey = null, ifNoneMatch = null, extra = {} } = {}) {
    const headers = { Accept: "application/json", ...extra };
    if (this.apiKey) {
      headers["X-API-Key"] = this.apiKey;
    } else if (claimToken) {
      headers["X-Claim-Token"] = claimToken;
    }
    if (idempotencyKey) {
      headers["Idempotency-Key"] = sanitizeIdempotencyKey(idempotencyKey);
    }
    if (ifNoneMatch) {
      headers["If-None-Match"] = ifNoneMatch;
    }
    return headers;
  }

  async request(path, { method = "GET", headers = {}, body = undefined, expectJson = true, maxRetries = 2 } = {}) {
    const url = `${this.apiBase}${path}`;
    let attempt = 0;

    while (true) {
      attempt += 1;
      const res = await fetch(url, { method, headers, body });

      if (res.status === 304) {
        return { status: 304, notModified: true, etag: res.headers.get("etag"), data: null };
      }

      if (res.status === 204) {
        return { status: 204, data: null };
      }

      // Respect 429 Retry-After or transient 5xx on idempotent/GET requests
      if ((res.status === 429 || res.status >= 500) && attempt <= maxRetries) {
        const retryAfterSec = Number(res.headers.get("retry-after") || "0");
        const delayMs = retryAfterSec > 0 ? Math.min(retryAfterSec * 1000, 10000) : attempt * 1200;
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }

      const contentType = res.headers.get("content-type") || "";
      let parsed;
      if (expectJson || contentType.includes("application/json")) {
        const text = await res.text();
        try {
          parsed = text ? JSON.parse(text) : null;
        } catch {
          parsed = { error: text };
        }
      } else {
        parsed = await res.text();
      }

      if (!res.ok) {
        const errMsg =
          (parsed && (parsed.error || (Array.isArray(parsed.detail) ? parsed.detail.map((d) => d.msg).join("; ") : parsed.detail))) ||
          `WhipScribe API error (${res.status})`;
        const errCode = (parsed && parsed.code) || `HTTP_${res.status}`;
        throw new WhipScribeError(errMsg, { status: res.status, code: errCode, details: parsed });
      }

      return {
        status: res.status,
        etag: res.headers.get("etag"),
        idempotentReplay: res.headers.get("x-idempotent-replay") === "true",
        data: parsed
      };
    }
  }

  async getMe() {
    const res = await this.request("/me", { headers: this.buildHeaders() });
    return res.data;
  }

  async getCredits() {
    if (!this.apiKey) return null;
    const res = await this.request("/credits", { headers: this.buildHeaders() });
    return res.data;
  }

  async listJobs({ limit = 20, offset = 0, status = "" } = {}) {
    if (!this.apiKey) return { jobs: [], count: 0, total: 0 };
    const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    if (status) qs.set("status", status);
    const res = await this.request(`/jobs?${qs.toString()}`, { headers: this.buildHeaders() });
    return res.data;
  }

  async submitUrl({ url, language = "auto", diarize = false, wordTimestamps = true, idempotencyKey = null }) {
    const key = idempotencyKey || makeIdempotencyKey("url", `${url}|${language}|${diarize}`);
    const res = await this.request("/transcribe/url", {
      method: "POST",
      headers: this.buildHeaders({ idempotencyKey: key, extra: { "Content-Type": "application/json" } }),
      body: JSON.stringify({
        url,
        language,
        diarize,
        word_timestamps: wordTimestamps,
        source: "url"
      })
    });
    return { ...res.data, idempotentReplay: res.idempotentReplay };
  }

  async submitFileBuffer({ buffer, filename, contentType = "audio/mpeg", language = "auto", diarize = false, wordTimestamps = true }) {
    const idempotencyKey = makeIdempotencyKey("file", buffer);

    // Use WhipScribe's direct-upload ticket flow for large recordings (> 15 MB)
    if (buffer.byteLength > DIRECT_UPLOAD_THRESHOLD_BYTES) {
      const initRes = await this.request("/uploads/init", {
        method: "POST",
        headers: this.buildHeaders({ idempotencyKey, extra: { "Content-Type": "application/json" } }),
        body: JSON.stringify({
          filename,
          content_type: contentType,
          size_bytes: buffer.byteLength,
          language,
          diarize,
          word_timestamps: wordTimestamps,
          source: "upload"
        })
      });
      const ticket = initRes.data;
      const putRes = await fetch(ticket.upload_url, {
        method: ticket.method || "PUT",
        headers: ticket.headers || {},
        body: buffer
      });
      if (!putRes.ok) {
        throw new WhipScribeError(`Direct upload failed (${putRes.status})`, {
          status: putRes.status,
          code: "DIRECT_UPLOAD_FAILED"
        });
      }
      const commitRes = await this.request(`/uploads/${ticket.job_id}/commit`, {
        method: "POST",
        headers: this.buildHeaders({
          claimToken: ticket.claim_token,
          extra: { "Content-Type": "application/json" }
        }),
        body: JSON.stringify({
          object_key: ticket.object_key,
          options: ticket.options,
          original_filename: filename
        })
      });
      return { ...commitRes.data, claim_token: commitRes.data.claim_token || ticket.claim_token };
    }

    // Standard multipart upload for files <= 15 MB
    const form = new FormData();
    form.append("file", new Blob([buffer], { type: contentType }), filename);
    form.append("language", language);
    form.append("word_timestamps", String(Boolean(wordTimestamps)));
    form.append("diarize", String(Boolean(diarize)));
    form.append("source", "upload");

    const res = await this.request("/transcribe", {
      method: "POST",
      headers: this.buildHeaders({ idempotencyKey }),
      body: form
    });
    return { ...res.data, idempotentReplay: res.idempotentReplay };
  }

  async getJob(jobId, { claimToken = null, etag = null } = {}) {
    return this.request(`/jobs/${encodeURIComponent(jobId)}`, {
      headers: this.buildHeaders({ claimToken, ifNoneMatch: etag })
    });
  }

  async getTranscript(jobId, { format = "json", claimToken = null } = {}) {
    const res = await this.request(`/jobs/${encodeURIComponent(jobId)}/result?format=${encodeURIComponent(format)}`, {
      headers: this.buildHeaders({ claimToken }),
      expectJson: format === "json"
    });
    return res.data;
  }

  async getInsights(jobId, { claimToken = null } = {}) {
    const res = await this.request(`/jobs/${encodeURIComponent(jobId)}/insights`, {
      headers: this.buildHeaders({ claimToken })
    });
    return res.data;
  }

  async getPlaybackUrl(jobId, { claimToken = null } = {}) {
    const res = await this.request(`/jobs/${encodeURIComponent(jobId)}/audio/url`, {
      headers: this.buildHeaders({ claimToken })
    });
    return {
      ...res.data,
      resolved_url: resolvePlaybackUrl(res.data, this.apiBase),
      fetched_at: Date.now()
    };
  }

  async deleteJob(jobId, { claimToken = null } = {}) {
    await this.request(`/jobs/${encodeURIComponent(jobId)}`, {
      method: "DELETE",
      headers: this.buildHeaders({ claimToken })
    });
  }
}
