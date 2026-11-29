#!/usr/bin/env node
// LLM proxy for ch3ss: an OpenAI-compatible /v1/chat/completions endpoint on
// 127.0.0.1 that forwards to the real provider with a key the app (and the
// coding agent running as the same user) can never read.
//
// - The client's model and API key are ignored; MODEL and UPSTREAM_KEY come
//   from the service's EnvironmentFile (root-only).
// - Caps: completion tokens per call, request size, requests per minute and
//   tokens per day (persisted in STATE_DIRECTORY). Over a cap -> HTTP 429/413.
// - The key never appears in responses or logs. Logs hold time, status and
//   token counts only.
// No external dependencies (Node >= 18).
"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

function int(value, fallback) {
  const n = Number.parseInt(value ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

const cfg = {
  host: "127.0.0.1",
  port: int(process.env.PORT, 8787),
  upstreamUrl: (process.env.UPSTREAM_URL || "https://api.openai.com/v1").replace(/\/+$/, ""),
  upstreamKey: process.env.UPSTREAM_KEY || "",
  model: process.env.MODEL || "gpt-6-luna",
  reasoningEffort: process.env.REASONING_EFFORT || "",
  maxCompletionTokens: int(process.env.MAX_COMPLETION_TOKENS, 4000),
  maxRequestBytes: int(process.env.MAX_REQUEST_BYTES, 200000),
  requestsPerMinute: int(process.env.REQUESTS_PER_MINUTE, 10),
  tokensPerDay: int(process.env.TOKENS_PER_DAY, 1000000),
  timeoutMs: int(process.env.UPSTREAM_TIMEOUT_MS, 60000),
  stateDir: process.env.STATE_DIRECTORY || "/var/lib/llm-proxy",
};

const configured = cfg.upstreamKey.length > 0 && cfg.upstreamKey !== "REPLACE_ME";
const usageFile = path.join(cfg.stateDir, "usage.json");

// --- Logging (never the key, never prompts) --------------------------------
function log(fields) {
  console.log(JSON.stringify({ time: new Date().toISOString(), ...fields }));
}

// --- Daily token budget, persisted -----------------------------------------
function today() {
  return new Date().toISOString().slice(0, 10); // UTC day
}

function loadUsage() {
  try {
    const data = JSON.parse(fs.readFileSync(usageFile, "utf8"));
    if (data && data.day === today()) return data;
  } catch {
    // Missing or unreadable: start a fresh day.
  }
  return { day: today(), tokens: 0, requests: 0 };
}

let usage = loadUsage();

function saveUsage() {
  const tmp = `${usageFile}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(usage), { mode: 0o600 });
    fs.renameSync(tmp, usageFile);
  } catch (error) {
    log({ event: "state_write_failed", code: error.code || "unknown" });
  }
}

function currentUsage() {
  if (usage.day !== today()) usage = { day: today(), tokens: 0, requests: 0 };
  return usage;
}

// --- Requests per minute, in memory ----------------------------------------
const recent = [];
function allowRequest() {
  const now = Date.now();
  while (recent.length > 0 && now - recent[0] > 60000) recent.shift();
  if (recent.length >= cfg.requestsPerMinute) return false;
  recent.push(now);
  return true;
}

// --- HTTP helpers -----------------------------------------------------------
function send(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text) });
  res.end(text);
}

function sendError(res, status, message, type) {
  send(res, status, { error: { message, type, code: status } });
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    req.on("data", (chunk) => {
      if (tooLarge) return; // drain the rest so the 413 reaches the client
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        chunks.length = 0;
        reject(Object.assign(new Error("too large"), { status: 413 }));
      } else {
        chunks.push(chunk);
      }
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

// Only these client fields are forwarded; model, key, stream and tools are not.
function buildUpstreamBody(body) {
  const requested = int(body.max_completion_tokens ?? body.max_tokens, cfg.maxCompletionTokens);
  const out = {
    model: cfg.model,
    messages: body.messages,
    max_completion_tokens: Math.min(requested, cfg.maxCompletionTokens),
  };
  if (cfg.reasoningEffort) out.reasoning_effort = cfg.reasoningEffort;
  if (body.response_format && typeof body.response_format === "object") {
    out.response_format = body.response_format;
  }
  return out;
}

async function handleCompletion(req, res) {
  if (!configured) {
    return sendError(res, 503, "LLM proxy is not configured yet", "proxy_not_configured");
  }
  const day = currentUsage();
  if (day.tokens >= cfg.tokensPerDay) {
    log({ status: 429, reason: "tokens_per_day", day_tokens: day.tokens });
    return sendError(res, 429, "Daily token limit reached", "proxy_daily_limit");
  }
  if (!allowRequest()) {
    log({ status: 429, reason: "requests_per_minute" });
    return sendError(res, 429, "Too many requests per minute", "proxy_rate_limit");
  }

  let body;
  try {
    body = JSON.parse(await readBody(req, cfg.maxRequestBytes));
  } catch (error) {
    if (error.status === 413) {
      log({ status: 413, reason: "request_too_large" });
      return sendError(res, 413, `Request larger than ${cfg.maxRequestBytes} bytes`, "proxy_request_too_large");
    }
    return sendError(res, 400, "Body must be JSON", "proxy_bad_request");
  }
  if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
    return sendError(res, 400, "messages must be a non-empty array", "proxy_bad_request");
  }
  if (body.stream === true) {
    return sendError(res, 400, "Streaming is not supported by the proxy", "proxy_bad_request");
  }

  const started = Date.now();
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), cfg.timeoutMs);
  let upstream;
  try {
    upstream = await fetch(`${cfg.upstreamUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.upstreamKey}` },
      body: JSON.stringify(buildUpstreamBody(body)),
      signal: stop.signal,
    });
  } catch (error) {
    clearTimeout(timer);
    const timedOut = error.name === "AbortError";
    log({ status: 502, reason: timedOut ? "upstream_timeout" : "upstream_unreachable", ms: Date.now() - started });
    return sendError(res, 502, timedOut ? "Upstream timed out" : "Upstream unreachable", "proxy_upstream_error");
  }

  let data;
  try {
    data = await upstream.json();
  } catch {
    data = null;
  } finally {
    clearTimeout(timer);
  }

  if (!upstream.ok || data === null) {
    // Upstream error bodies can quote parts of the key; only status and type pass.
    const type = typeof data?.error?.type === "string" ? data.error.type : "upstream_error";
    const status = upstream.ok ? 502 : upstream.status;
    log({ status, reason: "upstream_error", upstream_status: upstream.status, type, ms: Date.now() - started });
    return sendError(res, status, `Upstream error (status ${upstream.status}, ${type})`, type);
  }

  const u = data.usage || {};
  const total = int(u.total_tokens, 0) || int(u.prompt_tokens, 0) + int(u.completion_tokens, 0);
  day.tokens += total;
  day.requests += 1;
  saveUsage();
  log({
    status: 200,
    ms: Date.now() - started,
    prompt_tokens: u.prompt_tokens ?? null,
    completion_tokens: u.completion_tokens ?? null,
    reasoning_tokens: u.completion_tokens_details?.reasoning_tokens ?? null,
    total_tokens: total,
    day_tokens: day.tokens,
  });
  return send(res, 200, data);
}

const server = http.createServer((req, res) => {
  const url = (req.url || "").split("?")[0];
  if (req.method === "GET" && url === "/health") {
    const day = currentUsage();
    return send(res, 200, {
      ok: true,
      configured,
      model: cfg.model,
      day: day.day,
      day_tokens: day.tokens,
      tokens_per_day: cfg.tokensPerDay,
      requests_today: day.requests,
    });
  }
  if (req.method === "POST" && url === "/v1/chat/completions") {
    handleCompletion(req, res).catch(() => {
      log({ status: 500, reason: "internal_error" });
      if (!res.headersSent) sendError(res, 500, "Internal proxy error", "proxy_internal_error");
    });
    return;
  }
  sendError(res, 404, "Not found", "proxy_not_found");
});

server.listen(cfg.port, cfg.host, () => {
  log({
    event: "listening",
    address: `${cfg.host}:${cfg.port}`,
    configured,
    model: cfg.model,
    max_completion_tokens: cfg.maxCompletionTokens,
    max_request_bytes: cfg.maxRequestBytes,
    requests_per_minute: cfg.requestsPerMinute,
    tokens_per_day: cfg.tokensPerDay,
  });
});
