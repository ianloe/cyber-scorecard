import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { applySecurityHeaders } from "../worker/index";

function parseHeadersFile(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line === "/*" || line.startsWith("#")) continue;
    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;
    const name = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();
    result[name] = value;
  }
  return result;
}

describe("SEC-01 security headers parity", () => {
  it("keeps public/_headers and Worker applySecurityHeaders in exact sync", () => {
    const headersPath = path.resolve(process.cwd(), "public/_headers");
    expect(fs.existsSync(headersPath)).toBe(true);

    const fileHeaders = parseHeadersFile(fs.readFileSync(headersPath, "utf8"));
    const workerRes = applySecurityHeaders(new Response("ok"));

    const expectedKeys = [
      "content-security-policy",
      "x-content-type-options",
      "x-frame-options",
      "referrer-policy",
      "strict-transport-security",
      "cross-origin-opener-policy",
      "permissions-policy",
    ];

    for (const key of expectedKeys) {
      expect(fileHeaders[key], `Missing ${key} in public/_headers`).toBeTruthy();
      expect(
        workerRes.headers.get(key),
        `Mismatch for ${key} between public/_headers and Worker`
      ).toBe(fileHeaders[key]);
    }

    expect(fileHeaders["content-security-policy"]).toContain("form-action 'self'");
    expect(fileHeaders["content-security-policy"]).not.toContain("'unsafe-eval'");
    expect(fileHeaders["content-security-policy"]).toMatch(
      /script-src 'self' https:\/\/challenges\.cloudflare\.com/
    );
  });
});
