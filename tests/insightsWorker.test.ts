import { describe, expect, it, vi } from "vitest";
import { FRAMEWORK } from "../src/lib/framework";
import workerDefault, {
  handleInsightsRequest,
  normalizeClientIp,
  parseInsightsModelOutput,
  type Env,
} from "../worker/index";

function makeValidPayload() {
  return {
    profile: "Basic" as const,
    average: 2.5,
    lowest: 2.5,
    belowThreeCount: 13,
    gateTriggered: false,
    dimensions: FRAMEWORK.dimensions.map((d) => ({
      dimensionId: d.id,
      baseline: d.id === "d13" ? null : 3,
      aiReadiness: 2.5,
      dimensionScore: 2.5,
      isCritical: d.id === "d01",
    })),
    weakItems: [{ itemId: "d01-core-01", score: 2 as const }],
  };
}

function makeValidModelJson() {
  return JSON.stringify({
    executiveSummary: "Overall maturity is Basic due to gaps in core controls.",
    topRisks: [
      {
        dimensionId: "d01",
        title: "Threat intelligence gaps",
        whyItMatters: "Delays detection of active threats.",
      },
    ],
    priorityActions: [
      {
        dimensionId: "d01",
        action: "Integrate threat intelligence feeds into alerting.",
        horizon: "0-30 days",
        evidenceOfCompletion: "Feed ingestion active and reviewed weekly.",
      },
    ],
    strengths: ["Consistent baseline across several domains."],
    boardQuestions: ["Which critical dimensions are currently below 3.00?"],
  });
}

function makeEnv(overrides?: Partial<Env>): Env {
  return {
    ASSETS: { fetch: async () => new Response("ok") },
    RATE_LIMITER: { limit: async () => ({ success: true }) },
    DAILY_QUOTA: {
      idFromName: () => ({} as DurableObjectId),
      get: () =>
        ({
          fetch: async () =>
            new Response(JSON.stringify({ allowed: true, count: 1, cap: 40 }), {
              status: 200,
            }),
        }) as unknown as DurableObjectStub,
    } as unknown as DurableObjectNamespace,
    DAILY_AI_CAP: "40",
    OPENROUTER_API_KEY: "test-secret-key",
    OPENROUTER_MODEL: "nvidia/nemotron-3-ultra-550b-a55b:free",
    TURNSTILE_SECRET_KEY: "test-turnstile-secret",
    ALLOWED_HOSTNAMES: "app.example.com",
    ...overrides,
  };
}

function makeRequest(body: unknown, origin = "https://app.example.com") {
  return new Request("https://app.example.com/api/insights", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: origin,
      "CF-Connecting-IP": "203.0.113.10",
    },
    body: JSON.stringify(body),
  });
}

describe("insights worker", () => {
  it("strips reasoning tags and markdown code fences when parsing model output", () => {
    const wrapped = `<think>internal reasoning</think>\n\`\`\`json\n${makeValidModelJson()}\n\`\`\``;
    const parsed = parseInsightsModelOutput(wrapped);
    expect(parsed).not.toBeNull();
    expect(parsed?.topRisks[0].dimensionId).toBe("d01");
  });

  it("rejects cross-origin requests", async () => {
    const req = makeRequest(
      { turnstileToken: "tok", payload: makeValidPayload() },
      "https://evil.example.com"
    );
    const res = await handleInsightsRequest(req, makeEnv());
    expect(res.status).toBe(403);
  });

  it("rejects payloads with extra identifying fields", async () => {
    const req = makeRequest({
      turnstileToken: "tok",
      payload: {
        ...makeValidPayload(),
        organisation: "Secret Corp",
      },
    });
    const res = await handleInsightsRequest(req, makeEnv());
    expect(res.status).toBe(400);
  });

  it("enforces per-IP rate limiting", async () => {
    const env = makeEnv({
      RATE_LIMITER: {
        limit: async () => ({ success: false }),
      },
    });
    const req = makeRequest({
      turnstileToken: "tok",
      payload: makeValidPayload(),
    });
    const res = await handleInsightsRequest(req, env);
    expect(res.status).toBe(429);
  });

  it("verifies Turnstile and retries once on malformed OpenRouter output", async () => {
    let openRouterCalls = 0;
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("turnstile")) {
        return new Response(
          JSON.stringify({
            success: true,
            hostname: "app.example.com",
            action: "ai-insights",
          }),
          { status: 200 }
        );
      }
      openRouterCalls += 1;
      if (openRouterCalls === 1) {
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: "not valid json" } }],
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: makeValidModelJson() } }],
        }),
        { status: 200 }
      );
    });

    const req = makeRequest({
      turnstileToken: "valid-token",
      payload: makeValidPayload(),
    });
    const res = await handleInsightsRequest(
      req,
      makeEnv(),
      mockFetch as unknown as typeof fetch
    );

    expect(res.status).toBe(200);
    expect(openRouterCalls).toBe(2);
    const body = (await res.json()) as {
      model: string;
      content: { executiveSummary: string };
    };
    expect(body.model).toBe("nvidia/nemotron-3-ultra-550b-a55b:free");
    expect(body.content.executiveSummary).toContain("Basic");
  });

  it("handles OpenRouter 429 cleanly", async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("turnstile")) {
        return new Response(
          JSON.stringify({
            success: true,
            hostname: "app.example.com",
            action: "ai-insights",
          }),
          { status: 200 }
        );
      }
      return new Response("rate limited", { status: 429 });
    });

    const req = makeRequest({
      turnstileToken: "valid-token",
      payload: makeValidPayload(),
    });
    const res = await handleInsightsRequest(
      req,
      makeEnv(),
      mockFetch as unknown as typeof fetch
    );
    expect(res.status).toBe(429);
  });

  it("SEC-03: normalises IPv6 addresses to /64 prefix", () => {
    expect(normalizeClientIp("2001:db8:85a3:1:2:3:4:5")).toBe("2001:0db8:85a3:0001::/64");
    expect(normalizeClientIp("2001:db8::1")).toBe("2001:0db8:0000:0000::/64");
    expect(normalizeClientIp("203.0.113.10")).toBe("203.0.113.10");
  });

  it("SEC-03: fails closed (503) when RATE_LIMITER or DAILY_QUOTA is missing", async () => {
    const req1 = makeRequest({ turnstileToken: "tok", payload: makeValidPayload() });
    const resNoRl = await handleInsightsRequest(
      req1,
      makeEnv({ RATE_LIMITER: undefined })
    );
    expect(resNoRl.status).toBe(503);

    const req2 = makeRequest({ turnstileToken: "tok", payload: makeValidPayload() });
    const resNoQuota = await handleInsightsRequest(
      req2,
      makeEnv({ DAILY_QUOTA: undefined })
    );
    expect(resNoQuota.status).toBe(503);
  });

  it("SEC-03: returns 429 when global daily quota is reached", async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("turnstile")) {
        return new Response(
          JSON.stringify({
            success: true,
            hostname: "app.example.com",
            action: "ai-insights",
          }),
          { status: 200 }
        );
      }
      return new Response("unexpected", { status: 500 });
    });
    const env = makeEnv({
      DAILY_QUOTA: {
        idFromName: () => ({} as DurableObjectId),
        get: () =>
          ({
            fetch: async () =>
              new Response(JSON.stringify({ allowed: false, count: 40, cap: 40 }), {
                status: 429,
              }),
          }) as unknown as DurableObjectStub,
      } as unknown as DurableObjectNamespace,
    });
    const req = makeRequest({ turnstileToken: "tok", payload: makeValidPayload() });
    const res = await handleInsightsRequest(
      req,
      env,
      mockFetch as unknown as typeof fetch
    );
    expect(res.status).toBe(429);
  });

  it("SEC-04: rejects Turnstile response with foreign hostname or wrong action", async () => {
    const foreignHostFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          success: true,
          hostname: "foreign.example.net",
          action: "ai-insights",
        }),
        { status: 200 }
      )
    );
    const req1 = makeRequest({ turnstileToken: "tok", payload: makeValidPayload() });
    const res1 = await handleInsightsRequest(
      req1,
      makeEnv(),
      foreignHostFetch as unknown as typeof fetch
    );
    expect(res1.status).toBe(403);

    const wrongActionFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          success: true,
          hostname: "app.example.com",
          action: "login",
        }),
        { status: 200 }
      )
    );
    const req2 = makeRequest({ turnstileToken: "tok", payload: makeValidPayload() });
    const res2 = await handleInsightsRequest(
      req2,
      makeEnv(),
      wrongActionFetch as unknown as typeof fetch
    );
    expect(res2.status).toBe(403);
  });

  it("SEC-04: catches Turnstile network/JSON errors and fails closed with security headers", async () => {
    const errFetch = vi.fn(async () => {
      throw new Error("network down");
    });
    const req = makeRequest({ turnstileToken: "tok", payload: makeValidPayload() });
    const res = await handleInsightsRequest(
      req,
      makeEnv(),
      errFetch as unknown as typeof fetch
    );
    expect(res.status).toBe(502);
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("SEC-04: top-level fetch handler catches unexpected errors with generic JSON 500 and security headers", async () => {
    const badEnv = makeEnv({
      ASSETS: {
        fetch: async () => {
          throw new Error("boom");
        },
      },
    });
    const res = await workerDefault.fetch(
      new Request("https://app.example.com/"),
      badEnv
    );
    expect(res.status).toBe(500);
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    const json = (await res.json()) as { error: string };
    expect(json.error).toBe("Internal server error.");
  });

  it("SEC-06: requires Content-Type application/json (415 otherwise)", async () => {
    const req = new Request("https://app.example.com/api/insights", {
      method: "POST",
      headers: {
        "Content-Type": "text/plain",
        Origin: "https://app.example.com",
      },
      body: JSON.stringify({ turnstileToken: "tok", payload: makeValidPayload() }),
    });
    const res = await handleInsightsRequest(req, makeEnv());
    expect(res.status).toBe(415);
  });

  it("SEC-06: cancels streaming body incrementally as soon as it exceeds 32 KB", async () => {
    let chunksPulled = 0;
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksPulled += 1;
        controller.enqueue(new Uint8Array(20 * 1024).fill(65));
      },
      cancel() {
        cancelled = true;
      },
    });
    const req = new Request("https://app.example.com/api/insights", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://app.example.com",
      },
      body: stream,
      // @ts-expect-error duplex required by undici for ReadableStream body
      duplex: "half",
    });
    const res = await handleInsightsRequest(req, makeEnv());
    expect(res.status).toBe(413);
    expect(cancelled).toBe(true);
    expect(chunksPulled).toBeLessThanOrEqual(2);
  });

  it("SEC-07: rejects duplicate dimensionIds and duplicate weakItems", async () => {
    const dupDims = makeValidPayload();
    dupDims.dimensions = Array.from({ length: 13 }, () => ({
      dimensionId: "d01",
      baseline: 3,
      aiReadiness: 2.5,
      dimensionScore: 2.5,
      isCritical: false,
    }));
    const res1 = await handleInsightsRequest(
      makeRequest({ turnstileToken: "tok", payload: dupDims }),
      makeEnv()
    );
    expect(res1.status).toBe(400);

    const dupWeak = makeValidPayload();
    dupWeak.weakItems = [
      { itemId: "d01-core-01", score: 2 },
      { itemId: "d01-core-01", score: 2 },
    ];
    const res2 = await handleInsightsRequest(
      makeRequest({ turnstileToken: "tok", payload: dupWeak }),
      makeEnv()
    );
    expect(res2.status).toBe(400);
  });

  it("SEC-07: rejects payloads whose summary figures or profile contradict dimension scores", async () => {
    const badProfile = makeValidPayload();
    badProfile.profile = "Comprehensive" as unknown as "Basic";
    const res = await handleInsightsRequest(
      makeRequest({ turnstileToken: "tok", payload: badProfile }),
      makeEnv()
    );
    expect(res.status).toBe(400);
  });

  it("SEC-11: returns JSON 404 for unknown /api/* paths and 405 for wrong methods", async () => {
    const res404 = await workerDefault.fetch(
      new Request("https://app.example.com/api/does-not-exist"),
      makeEnv()
    );
    expect(res404.status).toBe(404);
    expect(res404.headers.get("Content-Type")).toContain("application/json");
    expect(res404.headers.get("X-Content-Type-Options")).toBe("nosniff");

    const res405Config = await workerDefault.fetch(
      new Request("https://app.example.com/api/config", { method: "POST" }),
      makeEnv()
    );
    expect(res405Config.status).toBe(405);
    expect(res405Config.headers.get("Content-Type")).toContain("application/json");
  });
});
