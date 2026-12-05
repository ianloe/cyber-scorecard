import { z } from "zod";
import { ALL_ITEM_IDS, DIMENSION_BY_ID, FRAMEWORK, ITEM_BY_ID } from "./framework";
import { SavedInsightsSchema, type SavedInsights } from "./insightsSchema";
import type { AnswersMap, ScoreValue } from "./scoring";

export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_DETAIL_LEN = 200;
export const MAX_NOTES_LEN = 4000;
export const DRAFT_STORAGE_KEY = "cyber-scorecard:draft:v1";
export const DRAFT_ENABLED_KEY = "cyber-scorecard:keep-draft";

export interface AssessmentDetails {
  organisation: string;
  assessor: string;
  assessmentDate: string;
}

export interface AssessmentState {
  details: AssessmentDetails;
  critical: string[];
  answers: AnswersMap;
  insights: SavedInsights | null;
}

export interface SavedAssessmentFile {
  schemaVersion: 1;
  frameworkId: string;
  frameworkVersion: string;
  savedAt: string;
  details: AssessmentDetails;
  critical: string[];
  answers: AnswersMap;
  insights: SavedInsights | null;
}

export interface LoadAssessmentResult {
  ok: true;
  state: AssessmentState;
  versionMismatch: boolean;
  invalidDateReplaced: boolean;
  fileVersion: string;
  skippedItemIds: string[];
  unansweredItemIds: string[];
}

export interface LoadAssessmentError {
  ok: false;
  error: string;
}

const RawAnswerSchema = z.object({
  score: z
    .union([
      z.literal(1),
      z.literal(2),
      z.literal(3),
      z.literal(4),
      z.literal(5),
      z.null(),
    ])
    .optional()
    .default(null),
  notes: z.string().max(MAX_NOTES_LEN).optional().default(""),
});

const RawSavedFileSchema = z.object({
  schemaVersion: z.number().int(),
  frameworkId: z.string().min(1).max(128),
  frameworkVersion: z.string().min(1).max(64),
  savedAt: z.string().max(64).optional().default(""),
  details: z
    .object({
      organisation: z.string().max(MAX_DETAIL_LEN).optional().default(""),
      assessor: z.string().max(MAX_DETAIL_LEN).optional().default(""),
      assessmentDate: z.string().max(MAX_DETAIL_LEN).optional().default(""),
    })
    .optional()
    .default({ organisation: "", assessor: "", assessmentDate: "" }),
  critical: z.array(z.string().max(64)).max(64).optional().default([]),
  answers: z.record(z.string().max(128), RawAnswerSchema).optional().default({}),
  insights: SavedInsightsSchema.nullable().optional().default(null),
});

export function createEmptyAnswers(): AnswersMap {
  const answers: AnswersMap = {};
  for (const id of ALL_ITEM_IDS) {
    answers[id] = { score: null, notes: "" };
  }
  return answers;
}

export function createEmptyState(): AssessmentState {
  return {
    details: {
      organisation: "",
      assessor: "",
      assessmentDate: new Date().toISOString().slice(0, 10),
    },
    critical: [],
    answers: createEmptyAnswers(),
    insights: null,
  };
}

export function buildExportPayload(state: AssessmentState): SavedAssessmentFile {
  const answers: AnswersMap = {};
  for (const id of ALL_ITEM_IDS) {
    const ans = state.answers[id];
    answers[id] = {
      score: (ans?.score ?? null) as ScoreValue | null,
      notes: (ans?.notes ?? "").slice(0, MAX_NOTES_LEN),
    };
  }

  return {
    schemaVersion: 1,
    frameworkId: FRAMEWORK.frameworkId,
    frameworkVersion: FRAMEWORK.frameworkVersion,
    savedAt: new Date().toISOString(),
    details: {
      organisation: state.details.organisation.slice(0, MAX_DETAIL_LEN),
      assessor: state.details.assessor.slice(0, MAX_DETAIL_LEN),
      assessmentDate: state.details.assessmentDate.slice(0, MAX_DETAIL_LEN),
    },
    critical: state.critical.filter((id) => DIMENSION_BY_ID.has(id)),
    answers,
    insights: state.insights,
  };
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [yStr, mStr, dStr] = value.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function sanitizeFilenameSlug(raw: string, fallback: string): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug.length > 0 ? slug : fallback;
}

export function buildDownloadFilename(organisation: string): string {
  const label = sanitizeFilenameSlug(organisation, "assessment");
  const date = new Date().toISOString().slice(0, 10);
  return `completeness-${label}-${date}.json`;
}

export function buildPdfFilename(
  organisation: string,
  assessmentDate: string
): string {
  const label = sanitizeFilenameSlug(organisation, "assessment");
  const trimmedDate = assessmentDate.trim();
  const safeDate = isValidIsoDate(trimmedDate)
    ? trimmedDate
    : new Date().toISOString().slice(0, 10);
  return `completeness-report-${label}-${safeDate}.pdf`;
}

export function parseUntrustedAssessmentJson(
  rawText: string,
  byteLength?: number,
  source: "file" | "draft" = "file"
): LoadAssessmentResult | LoadAssessmentError {
  const actualBytes =
    byteLength ?? new TextEncoder().encode(rawText).byteLength;
  if (actualBytes > MAX_UPLOAD_BYTES) {
    return {
      ok: false,
      error: "File exceeds the 2 MB maximum size limit.",
    };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      error: "The selected file is not valid JSON.",
    };
  }

  const parsed = RawSavedFileSchema.safeParse(parsedJson);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const path = firstIssue?.path?.join(".") || "file";
    return {
      ok: false,
      error: `Invalid assessment file format (${path}: ${firstIssue?.message ?? "validation failed"}).`,
    };
  }

  const data = parsed.data;
  if (data.schemaVersion !== 1) {
    return {
      ok: false,
      error: `Unsupported schemaVersion "${data.schemaVersion}". Only schemaVersion 1 is supported.`,
    };
  }

  if (data.frameworkId !== FRAMEWORK.frameworkId) {
    return {
      ok: false,
      error: `Unknown frameworkId "${data.frameworkId}". Expected "${FRAMEWORK.frameworkId}".`,
    };
  }

  const answers = createEmptyAnswers();
  const skippedItemIds: string[] = [];

  for (const [itemId, value] of Object.entries(data.answers)) {
    if (ITEM_BY_ID.has(itemId)) {
      answers[itemId] = {
        score: value.score,
        notes: value.notes,
      };
    } else {
      skippedItemIds.push(itemId);
    }
  }

  const unansweredItemIds = ALL_ITEM_IDS.filter(
    (id) => answers[id]?.score === null
  );

  const critical = Array.from(
    new Set(data.critical.filter((id) => DIMENSION_BY_ID.has(id)))
  );

  const insights: SavedInsights | null = data.insights
    ? {
        ...data.insights,
        provenance: source === "file" ? "imported" : data.insights.provenance,
      }
    : null;

  const rawDate = data.details.assessmentDate.trim();
  let assessmentDate = "";
  let invalidDateReplaced = false;
  if (rawDate !== "") {
    if (isValidIsoDate(rawDate)) {
      assessmentDate = rawDate;
    } else {
      invalidDateReplaced = true;
    }
  }

  return {
    ok: true,
    state: {
      details: {
        organisation: data.details.organisation,
        assessor: data.details.assessor,
        assessmentDate,
      },
      critical,
      answers,
      insights,
    },
    versionMismatch: data.frameworkVersion !== FRAMEWORK.frameworkVersion,
    invalidDateReplaced,
    fileVersion: data.frameworkVersion,
    skippedItemIds,
    unansweredItemIds,
  };
}

export function saveDraftToLocalStorage(state: AssessmentState): boolean {
  try {
    const payload = buildExportPayload(state);
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function loadDraftFromLocalStorage(): AssessmentState | null {
  try {
    const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const res = parseUntrustedAssessmentJson(raw, undefined, "draft");
    return res.ok ? res.state : null;
  } catch {
    return null;
  }
}

export function clearDraftFromLocalStorage(): boolean {
  try {
    localStorage.removeItem(DRAFT_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

export function getDraftEnabled(): boolean {
  try {
    return localStorage.getItem(DRAFT_ENABLED_KEY) !== "false";
  } catch {
    return true;
  }
}

export function setDraftEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(DRAFT_ENABLED_KEY, enabled ? "true" : "false");
    if (!enabled) {
      localStorage.removeItem(DRAFT_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}
