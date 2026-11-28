import { z } from "zod";
import { DIMENSION_BY_ID, ITEM_BY_ID } from "./framework";

export const InsightsDimensionPayloadSchema = z
  .object({
    dimensionId: z
      .string()
      .refine((id) => DIMENSION_BY_ID.has(id), "Unknown dimensionId"),
    baseline: z.number().min(1).max(5).nullable(),
    aiReadiness: z.number().min(1).max(5),
    dimensionScore: z.number().min(1).max(5),
    isCritical: z.boolean(),
  })
  .strict();

export const InsightsWeakItemPayloadSchema = z
  .object({
    itemId: z.string().refine((id) => ITEM_BY_ID.has(id), "Unknown itemId"),
    score: z.union([z.literal(1), z.literal(2)]),
  })
  .strict();

export const InsightsPrivacyPayloadSchema = z
  .object({
    profile: z.enum([
      "High risk",
      "Basic",
      "Moderate to strong",
      "Comprehensive",
    ]),
    average: z.number().min(1).max(5),
    lowest: z.number().min(1).max(5),
    belowThreeCount: z.number().int().min(0).max(13),
    gateTriggered: z.boolean(),
    dimensions: z.array(InsightsDimensionPayloadSchema).length(13),
    weakItems: z.array(InsightsWeakItemPayloadSchema).max(100),
  })
  .strict();

export const InsightsRequestSchema = z
  .object({
    turnstileToken: z.string().min(1).max(4096),
    payload: InsightsPrivacyPayloadSchema,
  })
  .strict();

export type InsightsPrivacyPayload = z.infer<
  typeof InsightsPrivacyPayloadSchema
>;
export type InsightsRequest = z.infer<typeof InsightsRequestSchema>;
