import { z } from "zod";
import { DIMENSION_BY_ID, FRAMEWORK, ITEM_BY_ID } from "./framework";
import { classifyAverage, isBelow } from "./scoring";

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
  .strict()
  .superRefine((data, ctx) => {
    const dimIds = new Set<string>();
    for (const d of data.dimensions) {
      if (dimIds.has(d.dimensionId)) {
        ctx.addIssue({
          code: "custom",
          message: `Duplicate dimensionId: ${d.dimensionId}`,
        });
        return;
      }
      dimIds.add(d.dimensionId);

      if (d.dimensionId === "d13") {
        if (
          d.baseline !== null ||
          Math.abs(d.dimensionScore - d.aiReadiness) > 1e-5
        ) {
          ctx.addIssue({
            code: "custom",
            message: "Dimension d13 score mismatch",
          });
          return;
        }
      } else {
        if (
          d.baseline === null ||
          Math.abs(d.dimensionScore - Math.min(d.baseline, d.aiReadiness)) >
            1e-5
        ) {
          ctx.addIssue({
            code: "custom",
            message: `Dimension ${d.dimensionId} score mismatch`,
          });
          return;
        }
      }
    }

    if (dimIds.size !== FRAMEWORK.dimensions.length) {
      ctx.addIssue({
        code: "custom",
        message: "All 13 dimensions must be present once",
      });
      return;
    }

    const weakIds = new Set<string>();
    for (const w of data.weakItems) {
      if (weakIds.has(w.itemId)) {
        ctx.addIssue({
          code: "custom",
          message: `Duplicate weak itemId: ${w.itemId}`,
        });
        return;
      }
      weakIds.add(w.itemId);
    }

    const scores = data.dimensions.map((d) => d.dimensionScore);
    const avg = scores.reduce((acc, s) => acc + s, 0) / scores.length;
    const low = Math.min(...scores);
    const belowThree = data.dimensions.filter((d) =>
      isBelow(d.dimensionScore, 3)
    ).length;

    if (Math.abs(avg - data.average) > 1e-5) {
      ctx.addIssue({ code: "custom", message: "Average score mismatch" });
      return;
    }
    if (Math.abs(low - data.lowest) > 1e-5) {
      ctx.addIssue({ code: "custom", message: "Lowest score mismatch" });
      return;
    }
    if (belowThree !== data.belowThreeCount) {
      ctx.addIssue({ code: "custom", message: "belowThreeCount mismatch" });
      return;
    }

    const unconstrained = classifyAverage(avg);
    const gateTriggered =
      data.dimensions.some(
        (d) => d.isCritical && isBelow(d.dimensionScore, 3)
      ) &&
      (unconstrained === "Moderate to strong" ||
        unconstrained === "Comprehensive");
    const expectedProfile = gateTriggered ? "Basic" : unconstrained;

    if (data.gateTriggered !== gateTriggered) {
      ctx.addIssue({ code: "custom", message: "gateTriggered mismatch" });
      return;
    }
    if (data.profile !== expectedProfile) {
      ctx.addIssue({ code: "custom", message: "profile mismatch" });
    }
  });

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
