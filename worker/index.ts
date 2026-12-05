import "../src/lib/zodConfig";
import { DIMENSION_BY_ID, ITEM_BY_ID } from "../src/lib/framework";
import {
  InsightsRequestSchema,
  type InsightsPrivacyPayload,
} from "../src/lib/insightsPayload";
import {
  InsightsContentSchema,
  type InsightsContent,
} from "../src/lib/insightsSchema";

export interface RateLimiterBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface SqlStorageLike {
  exec<T = Record<string, unknown>>(
    query: string,
    ...bindings: unknown[]
  ): { toArray(): T[] };
}

export interface DurableObjectStateLike {
  storage: {
    sql: SqlStorageLike;
  };
}

export interface DurableObjectStubLike {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export interface DurableObjectNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): DurableObjectStubLike;
}

export interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  RATE_LIMITER?: RateLimiterBinding;
  DAILY_QUOTA?: DurableObjectNamespaceLike;
  DAILY_AI_CAP?: string;
  ALLOWED_HOSTNAMES?: string;
  OPENROUTER_API_KEY?: string;
  OPENROUTER_MODEL?: string;
  TURNSTILE_SECRET_KEY?: string;
  TURNSTILE_SITE_KEY?: string;
}

const MAX_BODY_BYTES = 32 * 1024;
const TURNSTILE_TIMEOUT_MS = 10_000;
const TURNSTILE_TEST_SECRET = "1x0000000000000000000000000000000AA";
const EXPECTED_TURNSTILE_ACTION = "ai-insights";
const OPENROUTER_SHARED_BUDGET_MS = 120_000;
const OPENROUTER_MAX_TOKENS = 2200;

export class DailyQuotaDO {
  private readonly sql: SqlStorageLike;

  constructor(ctx: DurableObjectStateLike) {
    this.sql = ctx.storage.sql;
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS daily_quota (id INTEGER PRIMARY KEY CHECK (id = 1), day TEXT NOT NULL, count INTEGER NOT NULL)"
    );
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const capParam = Number(url.searchParams.get("cap") ?? "40");
    const cap =
      Number.isFinite(capParam) && capParam >= 0 ? Math.floor(capParam) : 40;
    const today = new Date().toISOString().slice(0, 10);

    const rows = this.sql
      .exec<{ day: string; count: number }>(
        "SELECT day, count FROM daily_quota WHERE id = 1"
      )
      .toArray();

    let count = 0;
    if (rows.length === 0) {
      this.sql.exec(
        "INSERT INTO daily_quota (id, day, count) VALUES (1, ?, 0)",
        today
      );
    } else if (rows[0].day !== today) {
      this.sql.exec(
        "UPDATE daily_quota SET day = ?, count = 0 WHERE id = 1",
        today
      );
    } else {
      count = rows[0].count;
    }

    if (count >= cap) {
      return new Response(JSON.stringify({ allowed: false, count, cap }), {
        status: 429,
        headers: { "Content-Type": "application/json" },
      });
    }

    const nextCount = count + 1;
    this.sql.exec("UPDATE daily_quota SET count = ? WHERE id = 1", nextCount);
    return new Response(
      JSON.stringify({ allowed: true, count: nextCount, cap }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }
}

export function normalizeClientIp(rawIp: string): string {
  const ip = rawIp.trim();
  if (!ip || ip === "unknown") return "unknown";
  if (!ip.includes(":")) return ip;

  // Expand IPv6 (including ::) to 8 hextets and mask to /64
  const parts = ip.split("::");
  if (parts.length > 2) return ip;

  const left = parts[0] ? parts[0].split(":").filter(Boolean) : [];
  const right = parts[1] ? parts[1].split(":").filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (missing < 0) return ip;

  const full = [
    ...left,
    ...Array<string>(missing).fill("0"),
    ...right,
  ].map((h) => h.padStart(4, "0").toLowerCase());

  if (full.length !== 8) return ip;
  return `${full[0]}:${full[1]}:${full[2]}:${full[3]}::/64`;
}

const CSP_POLICY = [
  "default-src 'self'",
  "script-src 'self' https://challenges.cloudflare.com",
  "frame-src https://challenges.cloudflare.com",
  "connect-src 'self' https://challenges.cloudflare.com",
  "img-src 'self' data: blob:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

export function applySecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Content-Security-Policy", CSP_POLICY);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Strict-Transport-Security", "max-age=31536000");
  headers.set("Cross-Origin-Opener-Policy", "same-origin");
  headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), payment=(), usb=()"
  );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return applySecurityHeaders(
    new Response(JSON.stringify(body), {
      status,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
    })
  );
}

export function stripReasoningAndCodeFences(raw: string): string {
  let text = raw.trim();
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    text = fenceMatch[1].trim();
  }
  const firstBrace = text.indexOf("{");
  const lastBrace = text.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    text = text.slice(firstBrace, lastBrace + 1);
  }
  return text;
}

export function parseInsightsModelOutput(raw: string): InsightsContent | null {
  const cleaned = stripReasoningAndCodeFences(raw);
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(cleaned);
  } catch {
    return null;
  }
  const validated = InsightsContentSchema.safeParse(parsedJson);
  if (!validated.success) {
    return null;
  }
  return validated.data;
}

function buildSystemPrompt(): string {
  return [
    "You are a cybersecurity governance advisor writing a concise, board-ready summary.",
    "Return valid JSON only, with no markdown fences, no commentary and no extra keys.",
    "Required JSON shape:",
    '{"executiveSummary": string, "topRisks": [{"dimensionId": string, "title": string, "whyItMatters": string}], "priorityActions": [{"dimensionId": string, "action": string, "horizon": "0-30 days" | "30-90 days" | "90+ days", "evidenceOfCompletion": string}], "strengths": string[], "boardQuestions": string[]}',
    "Strict rules:",
    "- Use British English throughout.",
    "- Never use em dashes anywhere.",
    "- Do not invent or mention any scores, percentages or statistics other than those supplied.",
    "- Do not make claims about the organisation, its sector, size or past incidents.",
    "- Do not claim compliance or non-compliance with any law, regulation or standard.",
    "- Do not mention any product, tool or vendor names.",
    "- Include at most 5 items in topRisks, at most 8 items in priorityActions, and at most 5 items in boardQuestions.",
    "- Every dimensionId must be one of the supplied dimensionIds (d01 to d13).",
  ].join("\n");
}

function buildUserPrompt(payload: InsightsPrivacyPayload): string {
  const dimLines = payload.dimensions.map((d) => {
    const meta = DIMENSION_BY_ID.get(d.dimensionId);
    const baselineStr =
      d.baseline === null ? "n/a" : d.baseline.toFixed(2);
    return `- ${d.dimensionId} (${meta?.number ?? ""}. ${meta?.name ?? d.dimensionId}): score=${d.dimensionScore.toFixed(2)}, baseline=${baselineStr}, aiReadiness=${d.aiReadiness.toFixed(2)}, critical=${d.isCritical}`;
  });

  const weakLines = payload.weakItems.map((w) => {
    const entry = ITEM_BY_ID.get(w.itemId);
    if (!entry) return `- ${w.itemId}: score=${w.score}/5`;
    return `- ${w.itemId} [${entry.dimension.id}, ${entry.item.set}, score=${w.score}/5] ${entry.item.component}: ${entry.item.question}`;
  });

  return [
    `Overall profile: ${payload.profile}`,
    `Average score: ${payload.average.toFixed(2)}`,
    `Lowest dimension score: ${payload.lowest.toFixed(2)}`,
    `Dimensions below 3.00: ${payload.belowThreeCount}`,
    `Criticality gate applied: ${payload.gateTriggered}`,
    "",
    "Dimension scores:",
    ...dimLines,
    "",
    weakLines.length > 0
      ? "Items scored 1 or 2:\n" + weakLines.join("\n")
      : "Items scored 1 or 2: none.",
  ].join("\n");
}

function isSameOrigin(request: Request): boolean {
  const reqUrl = new URL(request.url);
  const origin = request.headers.get("Origin");
  if (origin) {
    return origin === reqUrl.origin;
  }
  const secFetchSite = request.headers.get("Sec-Fetch-Site");
  if (secFetchSite) {
    return secFetchSite === "same-origin" || secFetchSite === "none";
  }
  return false;
}

async function verifyTurnstile(
  token: string,
  secret: string,
  remoteIp: string,
  requestHostname: string,
  allowedHostnamesRaw: string | undefined,
  fetchFn: typeof fetch
): Promise<{ ok: true } | { ok: false; status: number; message: string }> {
  const form = new URLSearchParams();
  form.set("secret", secret);
  form.set("response", token);
  if (remoteIp && remoteIp !== "unknown") {
    form.set("remoteip", remoteIp);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TURNSTILE_TIMEOUT_MS);

  let res: Response;
  try {
    res = await fetchFn(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        signal: controller.signal,
        body: form,
      }
    );
  } catch {
    return {
      ok: false,
      status: 502,
      message: "Turnstile verification service timed out or could not be reached.",
    };
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    return {
      ok: false,
      status: 502,
      message: "Turnstile verification service returned an error.",
    };
  }

  let data: { success?: boolean; hostname?: string; action?: string };
  try {
    data = (await res.json()) as {
      success?: boolean;
      hostname?: string;
      action?: string;
    };
  } catch {
    return {
      ok: false,
      status: 502,
      message: "Turnstile verification returned invalid JSON.",
    };
  }

  if (data.success !== true) {
    return {
      ok: false,
      status: 403,
      message: "Turnstile verification failed. Please retry the check.",
    };
  }

  const isLocalTestKey =
    secret === TURNSTILE_TEST_SECRET &&
    (requestHostname === "localhost" || requestHostname === "127.0.0.1");

  if (!isLocalTestKey) {
    const allowedSet = new Set(
      (allowedHostnamesRaw ?? "")
        .split(",")
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean)
    );
    const verifiedHostname = (data.hostname ?? "").trim().toLowerCase();
    if (!verifiedHostname || !allowedSet.has(verifiedHostname)) {
      return {
        ok: false,
        status: 403,
        message: "Turnstile hostname mismatch.",
      };
    }
    if (data.action !== EXPECTED_TURNSTILE_ACTION) {
      return {
        ok: false,
        status: 403,
        message: "Turnstile action mismatch.",
      };
    }
  }

  return { ok: true };
}

function combineAbortSignals(
  timeoutMs: number,
  clientSignal?: AbortSignal
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("timeout")), timeoutMs);

  const onClientAbort = () => controller.abort(clientSignal?.reason);
  if (clientSignal) {
    if (clientSignal.aborted) {
      controller.abort(clientSignal.reason);
    } else {
      clientSignal.addEventListener("abort", onClientAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (clientSignal) {
        clientSignal.removeEventListener("abort", onClientAbort);
      }
    },
  };
}

async function consumeDailyQuota(env: Env): Promise<boolean> {
  if (!env.DAILY_QUOTA) return false;
  const cap = Number(env.DAILY_AI_CAP ?? "40");
  const safeCap = Number.isFinite(cap) && cap >= 0 ? Math.floor(cap) : 40;
  const id = env.DAILY_QUOTA.idFromName("global-daily-quota");
  const stub = env.DAILY_QUOTA.get(id);
  const res = await stub.fetch(`https://daily-quota/consume?cap=${safeCap}`, {
    method: "POST",
  });
  return res.ok;
}

async function callOpenRouter(
  model: string,
  apiKey: string,
  payload: InsightsPrivacyPayload,
  fetchFn: typeof fetch,
  timeoutMs: number,
  clientSignal?: AbortSignal
): Promise<
  | { ok: true; content: InsightsContent }
  | { ok: false; status: number; message: string; retryable: boolean }
> {
  if (timeoutMs <= 0) {
    return {
      ok: false,
      status: 504,
      message: "AI insights request timed out.",
      retryable: false,
    };
  }

  const { signal, cleanup } = combineAbortSignals(timeoutMs, clientSignal);

  try {
    const res = await fetchFn("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: OPENROUTER_MAX_TOKENS,
        messages: [
          { role: "system", content: buildSystemPrompt() },
          { role: "user", content: buildUserPrompt(payload) },
        ],
      }),
    });

    if (res.status === 429) {
      return {
        ok: false,
        status: 429,
        message:
          "AI insights rate limit reached (OpenRouter free tier limit). Please try again later or use the rule-based summary.",
        retryable: false,
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        status: 502,
        message: `AI provider returned an error (HTTP ${res.status}).`,
        retryable: false,
      };
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawContent = data?.choices?.[0]?.message?.content;
    if (typeof rawContent !== "string") {
      return {
        ok: false,
        status: 502,
        message: "AI provider returned an empty response.",
        retryable: true,
      };
    }

    const parsed = parseInsightsModelOutput(rawContent);
    if (!parsed) {
      return {
        ok: false,
        status: 502,
        message: "AI provider returned malformed JSON output.",
        retryable: true,
      };
    }

    return { ok: true, content: parsed };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return {
        ok: false,
        status: 504,
        message: "AI insights request timed out or was cancelled.",
        retryable: false,
      };
    }
    return {
      ok: false,
      status: 502,
      message: "Could not reach the AI provider.",
      retryable: false,
    };
  } finally {
    cleanup();
  }
}

async function readBodyWithLimit(
  request: Request,
  maxBytes: number
): Promise<{ ok: true; text: string } | { ok: false }> {
  const contentLengthHeader = request.headers.get("Content-Length");
  if (contentLengthHeader && Number(contentLengthHeader) > maxBytes) {
    return { ok: false };
  }

  if (!request.body) {
    return { ok: true, text: "" };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          return { ok: false };
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(combined) };
}

export async function handleInsightsRequest(
  request: Request,
  env: Env,
  fetchFn: typeof fetch = fetch
): Promise<Response> {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  if (!isSameOrigin(request)) {
    return jsonResponse({ error: "Cross-origin requests are not permitted." }, 403);
  }

  const contentType = (request.headers.get("Content-Type") ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (contentType !== "application/json") {
    return jsonResponse(
      { error: "Content-Type must be application/json." },
      415
    );
  }

  const bodyRead = await readBodyWithLimit(request, MAX_BODY_BYTES);
  if (!bodyRead.ok) {
    return jsonResponse({ error: "Request body exceeds 32 KB limit." }, 413);
  }
  const rawBody = bodyRead.text;

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(rawBody);
  } catch {
    return jsonResponse({ error: "Invalid JSON request body." }, 400);
  }

  const validated = InsightsRequestSchema.safeParse(parsedBody);
  if (!validated.success) {
    return jsonResponse(
      {
        error:
          "Invalid payload. Extra fields, identifying details, or out-of-range values are rejected.",
      },
      400
    );
  }

  if (!env.RATE_LIMITER || !env.DAILY_QUOTA) {
    return jsonResponse(
      { error: "Rate limiting or daily quota service is not configured." },
      503
    );
  }

  const rawIp = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const clientIpKey = normalizeClientIp(rawIp);
  const rl = await env.RATE_LIMITER.limit({ key: clientIpKey });
  if (!rl.success) {
    return jsonResponse(
      { error: "Too many requests from your network. Please wait a minute." },
      429
    );
  }

  if (!env.TURNSTILE_SECRET_KEY) {
    return jsonResponse(
      { error: "Server Turnstile verification is not configured." },
      500
    );
  }

  const turnstileResult = await verifyTurnstile(
    validated.data.turnstileToken,
    env.TURNSTILE_SECRET_KEY,
    rawIp,
    new URL(request.url).hostname.toLowerCase(),
    env.ALLOWED_HOSTNAMES,
    fetchFn
  );
  if (!turnstileResult.ok) {
    return jsonResponse({ error: turnstileResult.message }, turnstileResult.status);
  }

  if (!env.OPENROUTER_API_KEY) {
    return jsonResponse(
      { error: "Server AI key is not configured." },
      500
    );
  }

  const quotaOk1 = await consumeDailyQuota(env);
  if (!quotaOk1) {
    return jsonResponse(
      {
        error:
          "The shared daily AI insights cap has been reached. Please use the rule-based summary or try again tomorrow.",
      },
      429
    );
  }

  const model =
    env.OPENROUTER_MODEL || "nvidia/nemotron-3-ultra-550b-a55b:free";
  const deadline = Date.now() + OPENROUTER_SHARED_BUDGET_MS;

  let attempt = await callOpenRouter(
    model,
    env.OPENROUTER_API_KEY,
    validated.data.payload,
    fetchFn,
    deadline - Date.now(),
    request.signal
  );

  if (!attempt.ok && attempt.retryable && deadline - Date.now() > 1000) {
    const quotaOk2 = await consumeDailyQuota(env);
    if (!quotaOk2) {
      return jsonResponse(
        {
          error:
            "The shared daily AI insights cap was reached before retrying. Please use the rule-based summary.",
        },
        429
      );
    }
    attempt = await callOpenRouter(
      model,
      env.OPENROUTER_API_KEY,
      validated.data.payload,
      fetchFn,
      deadline - Date.now(),
      request.signal
    );
  }

  if (!attempt.ok) {
    return jsonResponse({ error: attempt.message }, attempt.status);
  }

  return jsonResponse({
    generatedAt: new Date().toISOString(),
    model,
    content: attempt.content,
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      const url = new URL(request.url);

      if (url.pathname === "/api/config") {
        if (request.method !== "GET") {
          return jsonResponse({ error: "Method not allowed." }, 405);
        }
        return jsonResponse({
          turnstileSiteKey: env.TURNSTILE_SITE_KEY ?? "",
        });
      }

      if (url.pathname === "/api/insights") {
        return await handleInsightsRequest(request, env);
      }

      if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
        return jsonResponse({ error: "Not found." }, 404);
      }

      const assetResponse = await env.ASSETS.fetch(request);
      return applySecurityHeaders(assetResponse);
    } catch {
      return jsonResponse({ error: "Internal server error." }, 500);
    }
  },
};
