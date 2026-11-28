import { describe, expect, it } from "vitest";
import { FRAMEWORK } from "../src/lib/framework";
import {
  calculateScores,
  classifyAverage,
  computeInputHash,
  formatBaseline,
  formatScore,
  type AnswersMap,
  type ScoreValue,
} from "../src/lib/scoring";

function makeUniformAnswers(score: ScoreValue): AnswersMap {
  const answers: AnswersMap = {};
  for (const dim of FRAMEWORK.dimensions) {
    for (const item of dim.items) {
      answers[item.id] = { score, notes: "" };
    }
  }
  return answers;
}

function makeDimensionScores(scores: ScoreValue[]): AnswersMap {
  if (scores.length !== FRAMEWORK.dimensions.length) {
    throw new Error("Expected 13 dimension scores");
  }
  const answers: AnswersMap = {};
  FRAMEWORK.dimensions.forEach((dim, idx) => {
    const score = scores[idx];
    for (const item of dim.items) {
      answers[item.id] = { score, notes: "" };
    }
  });
  return answers;
}

describe("scoring engine", () => {
  it("calculates [3,2,3,3,3,4,2,4,2,3,3,2,2] as 36/13 (2.77), lowest 2, five below 3, Basic", () => {
    const answers = makeDimensionScores([3, 2, 3, 3, 3, 4, 2, 4, 2, 3, 3, 2, 2]);
    const result = calculateScores(answers, []);

    expect(result.isComplete).toBe(true);
    expect(result.average).toBeCloseTo(36 / 13, 10);
    expect(formatScore(result.average)).toBe("2.77");
    expect(result.lowest).toBe(2);
    expect(result.belowThreeCount).toBe(5);
    expect(result.profile).toBe("Basic");
    expect(result.gateTriggered).toBe(false);
  });

  it("calculates Dimension 1 with Core [3,4,3,2,3,4,3] and AI [5,3] as baseline 22/7 (3.14), AI 4.00, score 3.14", () => {
    const answers = makeUniformAnswers(3);
    const d1 = FRAMEWORK.dimensions[0];
    const coreItems = d1.items.filter((i) => i.set === "core");
    const aiItems = d1.items.filter((i) => i.set === "ai");

    const coreScores: ScoreValue[] = [3, 4, 3, 2, 3, 4, 3];
    const aiScores: ScoreValue[] = [5, 3];

    coreItems.forEach((item, idx) => {
      answers[item.id] = { score: coreScores[idx], notes: "" };
    });
    aiItems.forEach((item, idx) => {
      answers[item.id] = { score: aiScores[idx], notes: "" };
    });

    const result = calculateScores(answers, []);
    const d1Result = result.dimensions[0];

    expect(d1Result.baseline).toBeCloseTo(22 / 7, 10);
    expect(formatBaseline(d1Result)).toBe("3.14");
    expect(d1Result.aiReadiness).toBe(4);
    expect(formatScore(d1Result.aiReadiness)).toBe("4.00");
    expect(d1Result.dimensionScore).toBeCloseTo(22 / 7, 10);
    expect(formatScore(d1Result.dimensionScore)).toBe("3.14");
  });

  it("handles Dimension 13 having no Core items (baseline n/a, score equals aiReadiness)", () => {
    const answers = makeUniformAnswers(4);
    const result = calculateScores(answers, []);
    const d13 = result.dimensions[12];

    expect(d13.dimensionId).toBe("d13");
    expect(d13.hasCore).toBe(false);
    expect(d13.baseline).toBeNull();
    expect(formatBaseline(d13)).toBe("n/a");
    expect(d13.aiReadiness).toBe(4);
    expect(d13.dimensionScore).toBe(4);
  });

  it("gates all 5s with one critical dimension at 2 to Basic and records the gate cause", () => {
    const answers = makeUniformAnswers(5);
    const d7 = FRAMEWORK.dimensions[6];
    for (const item of d7.items) {
      answers[item.id] = { score: 2, notes: "" };
    }

    const result = calculateScores(answers, ["d07"]);
    expect(result.isComplete).toBe(true);
    expect(result.unconstrainedProfile).toBe("Comprehensive");
    expect(result.profile).toBe("Basic");
    expect(result.gateTriggered).toBe(true);
    expect(result.gateDimensions).toHaveLength(1);
    expect(result.gateDimensions[0].dimensionId).toBe("d07");
  });

  it("keeps High risk as High risk even when a critical dimension is below 3", () => {
    const answers = makeUniformAnswers(1);
    const result = calculateScores(answers, ["d01"]);

    expect(result.isComplete).toBe(true);
    expect(result.average).toBe(1);
    expect(result.unconstrainedProfile).toBe("High risk");
    expect(result.profile).toBe("High risk");
    expect(result.gateTriggered).toBe(false);
  });

  it("reports Incomplete when one item is missing and lists the missing item", () => {
    const answers = makeUniformAnswers(4);
    const missingId = FRAMEWORK.dimensions[2].items[1].id;
    answers[missingId] = { score: null, notes: "pending" };

    const result = calculateScores(answers, []);
    expect(result.isComplete).toBe(false);
    expect(result.average).toBeNull();
    expect(result.lowest).toBeNull();
    expect(result.profile).toBe("Incomplete");
    expect(result.missingItems).toHaveLength(1);
    expect(result.missingItems[0].itemId).toBe(missingId);
    expect(result.missingItems[0].dimensionId).toBe("d03");
  });

  it("respects exact band boundaries at 2, 3 and 4 with floating-point tolerance", () => {
    expect(classifyAverage(1.999999)).toBe("High risk");
    expect(classifyAverage(2)).toBe("Basic");
    expect(classifyAverage(2 - 1e-12)).toBe("Basic");
    expect(classifyAverage(2.999999)).toBe("Basic");
    expect(classifyAverage(3)).toBe("Moderate to strong");
    expect(classifyAverage(3 - 1e-12)).toBe("Moderate to strong");
    expect(classifyAverage(3.999999)).toBe("Moderate to strong");
    expect(classifyAverage(4)).toBe("Comprehensive");
    expect(classifyAverage(4 - 1e-12)).toBe("Comprehensive");

    // Critical dimension at exactly 3.0 (even with tiny float drift) must not trigger gate
    const answers = makeUniformAnswers(5);
    const d1 = FRAMEWORK.dimensions[0];
    d1.items.forEach((item) => {
      answers[item.id] = { score: 3, notes: "" };
    });
    const res = calculateScores(answers, ["d01"]);
    expect(res.gateTriggered).toBe(false);
    expect(res.profile).toBe("Comprehensive");
  });

  it("computes deterministic inputHash that changes when scores or critical flags change", () => {
    const a1 = makeUniformAnswers(3);
    const a2 = makeUniformAnswers(3);
    a2["d01-core-01"] = { score: 3, notes: "extra note does not change score hash" };
    expect(computeInputHash(a1, ["d01"])).toBe(computeInputHash(a2, ["d01"]));

    a2["d01-core-01"] = { score: 4, notes: "" };
    expect(computeInputHash(a1, ["d01"])).not.toBe(computeInputHash(a2, ["d01"]));
    expect(computeInputHash(a1, ["d01"])).not.toBe(computeInputHash(a1, ["d02"]));
  });
});
