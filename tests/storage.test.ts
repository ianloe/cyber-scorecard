import { describe, expect, it } from "vitest";
import { FRAMEWORK } from "../src/lib/framework";
import {
  MAX_UPLOAD_BYTES,
  buildDownloadFilename,
  buildExportPayload,
  buildPdfFilename,
  createEmptyState,
  parseUntrustedAssessmentJson,
} from "../src/lib/storage";

describe("file validation and save/load", () => {
  it("round-trips answers, notes, details, and critical flags", () => {
    const state = createEmptyState();
    state.details = {
      organisation: "Tactics Solutions",
      assessor: "Jane Doe",
      assessmentDate: "2026-11-28",
    };
    state.critical = ["d01", "d03"];
    state.answers["d01-core-01"] = { score: 4, notes: "Verified in SIEM" };
    state.answers["d13-ai-06"] = { score: 2, notes: "Kill switch untested" };

    const exported = buildExportPayload(state);
    const json = JSON.stringify(exported);
    const loaded = parseUntrustedAssessmentJson(json);

    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    expect(loaded.versionMismatch).toBe(false);
    expect(loaded.state.details).toEqual(state.details);
    expect(loaded.state.critical).toEqual(["d01", "d03"]);
    expect(loaded.state.answers["d01-core-01"]).toEqual({
      score: 4,
      notes: "Verified in SIEM",
    });
    expect(loaded.state.answers["d13-ai-06"]).toEqual({
      score: 2,
      notes: "Kill switch untested",
    });
  });

  it("rejects files over 2 MB", () => {
    const res = parseUntrustedAssessmentJson("{}", MAX_UPLOAD_BYTES + 1);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain("2 MB");
    }
  });

  it("rejects invalid JSON, unknown schemaVersion, and unknown frameworkId", () => {
    const badJson = parseUntrustedAssessmentJson("{not json");
    expect(badJson.ok).toBe(false);

    const badSchema = parseUntrustedAssessmentJson(
      JSON.stringify({
        schemaVersion: 99,
        frameworkId: FRAMEWORK.frameworkId,
        frameworkVersion: FRAMEWORK.frameworkVersion,
      })
    );
    expect(badSchema.ok).toBe(false);
    if (!badSchema.ok) expect(badSchema.error).toContain("schemaVersion");

    const badFramework = parseUntrustedAssessmentJson(
      JSON.stringify({
        schemaVersion: 1,
        frameworkId: "other-framework",
        frameworkVersion: "1.0",
      })
    );
    expect(badFramework.ok).toBe(false);
    if (!badFramework.ok) expect(badFramework.error).toContain("frameworkId");
  });

  it("ignores unknown item IDs and reports version mismatch and unanswered items", () => {
    const payload = {
      schemaVersion: 1,
      frameworkId: FRAMEWORK.frameworkId,
      frameworkVersion: "2025.01",
      savedAt: "2025-01-01T00:00:00Z",
      details: { organisation: "Acme", assessor: "", assessmentDate: "" },
      critical: ["d01", "d99-unknown"],
      answers: {
        "d01-core-01": { score: 5, notes: "OK" },
        "legacy-item-99": { score: 3, notes: "Old item" },
      },
      insights: null,
    };

    const res = parseUntrustedAssessmentJson(JSON.stringify(payload));
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.versionMismatch).toBe(true);
    expect(res.fileVersion).toBe("2025.01");
    expect(res.skippedItemIds).toEqual(["legacy-item-99"]);
    expect(res.state.critical).toEqual(["d01"]);
    expect(res.state.answers["d01-core-01"].score).toBe(5);
    expect(res.unansweredItemIds.length).toBeGreaterThan(0);
    expect(res.unansweredItemIds).not.toContain("d01-core-01");
  });

  it("rejects notes exceeding max length", () => {
    const payload = {
      schemaVersion: 1,
      frameworkId: FRAMEWORK.frameworkId,
      frameworkVersion: FRAMEWORK.frameworkVersion,
      answers: {
        "d01-core-01": { score: 3, notes: "x".repeat(5000) },
      },
    };
    const res = parseUntrustedAssessmentJson(JSON.stringify(payload));
    expect(res.ok).toBe(false);
  });

  it("builds safe export filenames", () => {
    const name1 = buildDownloadFilename("Tactics Solutions Pte Ltd");
    expect(name1).toMatch(/^completeness-tactics-solutions-pte-ltd-\d{4}-\d{2}-\d{2}\.json$/);
    const name2 = buildDownloadFilename("   ");
    expect(name2).toMatch(/^completeness-assessment-\d{4}-\d{2}-\d{2}\.json$/);
  });

  it("SEC-05: forces imported provenance on uploaded files even if file claims api", () => {
    const payload = {
      schemaVersion: 1,
      frameworkId: FRAMEWORK.frameworkId,
      frameworkVersion: FRAMEWORK.frameworkVersion,
      answers: {},
      insights: {
        generatedAt: "2026-12-01T00:00:00Z",
        model: "forged/model",
        inputHash: "0000000000000000",
        provenance: "api",
        content: {
          executiveSummary: "Forged summary",
          topRisks: [],
          priorityActions: [],
          strengths: [],
          boardQuestions: [],
        },
      },
    };
    const loaded = parseUntrustedAssessmentJson(JSON.stringify(payload));
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.state.insights?.provenance).toBe("imported");

    const reExported = buildExportPayload(loaded.state);
    expect(reExported.insights?.provenance).toBe("imported");
  });

  it("SEC-09: replaces invalid assessmentDate with empty string on load and notifies user", () => {
    const payload = {
      schemaVersion: 1,
      frameworkId: FRAMEWORK.frameworkId,
      frameworkVersion: FRAMEWORK.frameworkVersion,
      details: {
        organisation: "Acme",
        assessor: "Bob",
        assessmentDate: "../../not-a-date",
      },
      answers: {},
    };
    const loaded = parseUntrustedAssessmentJson(JSON.stringify(payload));
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.state.details.assessmentDate).toBe("");
    expect((loaded as unknown as { invalidDateReplaced?: boolean }).invalidDateReplaced).toBe(true);

    const feb30 = {
      ...payload,
      details: { ...payload.details, assessmentDate: "2026-02-30" },
    };
    const loadedFeb30 = parseUntrustedAssessmentJson(JSON.stringify(feb30));
    expect(loadedFeb30.ok).toBe(true);
    if (!loadedFeb30.ok) return;
    expect(loadedFeb30.state.details.assessmentDate).toBe("");

    const pdfName = buildPdfFilename("../../Evil Org!", "../../not-a-date");
    expect(pdfName).toMatch(/^completeness-report-evil-org-\d{4}-\d{2}-\d{2}\.pdf$/);
    expect(pdfName).not.toContain("..");
    expect(pdfName).not.toContain("/");
  });

  it("REL-01: round-trips 95 items with 4,000 non-ASCII characters each without hitting upload limit", () => {
    const state = createEmptyState();
    const note = "中".repeat(4000);
    for (const dim of FRAMEWORK.dimensions) {
      for (const item of dim.items) {
        state.answers[item.id] = { score: 3, notes: note };
      }
    }
    const exported = buildExportPayload(state);
    const json = JSON.stringify(exported);
    const loaded = parseUntrustedAssessmentJson(json);
    expect(loaded.ok).toBe(true);
  });
});
