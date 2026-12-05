import { z } from "zod";
import { DIMENSION_BY_ID } from "./framework";

export const VALID_HORIZONS = ["0-30 days", "30-90 days", "90+ days"] as const;

const dimensionIdSchema = z
  .string()
  .min(1)
  .max(32)
  .refine((id) => DIMENSION_BY_ID.has(id), {
    message: "Unknown dimensionId",
  });

export const InsightsContentSchema = z.object({
  executiveSummary: z.string().min(1).max(2500),
  topRisks: z
    .array(
      z.object({
        dimensionId: dimensionIdSchema,
        title: z.string().min(1).max(200),
        whyItMatters: z.string().min(1).max(1000),
      })
    )
    .max(5),
  priorityActions: z
    .array(
      z.object({
        dimensionId: dimensionIdSchema,
        action: z.string().min(1).max(500),
        horizon: z.enum(VALID_HORIZONS),
        evidenceOfCompletion: z.string().min(1).max(500),
      })
    )
    .max(8),
  strengths: z.array(z.string().min(1).max(400)).max(10),
  boardQuestions: z.array(z.string().min(1).max(400)).max(5),
});

export type InsightsContent = z.infer<typeof InsightsContentSchema>;

export const SavedInsightsSchema = z.object({
  generatedAt: z.string().min(1).max(64),
  model: z.string().min(1).max(200),
  inputHash: z.string().min(1).max(64),
  provenance: z.enum(["api", "imported"]).optional().default("imported"),
  content: InsightsContentSchema,
});

export type SavedInsights = z.infer<typeof SavedInsightsSchema>;
