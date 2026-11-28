import { FRAMEWORK, type FrameworkDimension, type ItemSet } from "./framework";

export type ScoreValue = 1 | 2 | 3 | 4 | 5;

export interface ItemAnswer {
  score: ScoreValue | null;
  notes: string;
}

export type AnswersMap = Record<string, ItemAnswer>;

export type ProfileLabel =
  | "Incomplete"
  | "High risk"
  | "Basic"
  | "Moderate to strong"
  | "Comprehensive";

export interface MissingItemRef {
  dimensionId: string;
  dimensionNumber: number;
  dimensionName: string;
  itemId: string;
  component: string;
  set: ItemSet;
}

export interface DimensionScoreResult {
  dimensionId: string;
  number: number;
  name: string;
  hasCore: boolean;
  coreCount: number;
  coreScoredCount: number;
  aiCount: number;
  aiScoredCount: number;
  baseline: number | null;
  aiReadiness: number | null;
  dimensionScore: number | null;
  isComplete: boolean;
  isCritical: boolean;
  belowThree: boolean;
}

export interface GateDimensionRef {
  dimensionId: string;
  number: number;
  name: string;
  score: number;
}

export interface AssessmentScoreResult {
  isComplete: boolean;
  totalItems: number;
  scoredItems: number;
  dimensions: DimensionScoreResult[];
  missingItems: MissingItemRef[];
  average: number | null;
  lowest: number | null;
  belowThreeCount: number | null;
  unconstrainedProfile: ProfileLabel;
  profile: ProfileLabel;
  gateTriggered: boolean;
  gateDimensions: GateDimensionRef[];
}

const EPSILON = 1e-9;

export function isBelow(value: number, boundary: number): boolean {
  return value < boundary - EPSILON;
}

export function formatScore(value: number | null): string {
  if (value === null) return "Incomplete";
  return value.toFixed(2);
}

export function formatBaseline(dim: DimensionScoreResult): string {
  if (!dim.hasCore) return "n/a";
  if (dim.baseline === null) return "Incomplete";
  return dim.baseline.toFixed(2);
}

function meanOfItems(
  dimension: FrameworkDimension,
  set: ItemSet,
  answers: AnswersMap
): { mean: number | null; total: number; scored: number } {
  const items = dimension.items.filter((item) => item.set === set);
  if (items.length === 0) {
    return { mean: null, total: 0, scored: 0 };
  }
  let sum = 0;
  let scored = 0;
  for (const item of items) {
    const ans = answers[item.id];
    if (ans && ans.score !== null) {
      sum += ans.score;
      scored += 1;
    }
  }
  if (scored < items.length) {
    return { mean: null, total: items.length, scored };
  }
  return { mean: sum / items.length, total: items.length, scored };
}

export function classifyAverage(average: number): Exclude<ProfileLabel, "Incomplete"> {
  if (isBelow(average, 2)) return "High risk";
  if (isBelow(average, 3)) return "Basic";
  if (isBelow(average, 4)) return "Moderate to strong";
  return "Comprehensive";
}

export function calculateScores(
  answers: AnswersMap,
  criticalDimensionIds: ReadonlySet<string> | readonly string[]
): AssessmentScoreResult {
  const criticalSet =
    criticalDimensionIds instanceof Set
      ? criticalDimensionIds
      : new Set(criticalDimensionIds);

  const dimensions: DimensionScoreResult[] = [];
  const missingItems: MissingItemRef[] = [];
  let totalItems = 0;
  let scoredItems = 0;

  for (const dim of FRAMEWORK.dimensions) {
    const core = meanOfItems(dim, "core", answers);
    const ai = meanOfItems(dim, "ai", answers);
    const hasCore = core.total > 0;

    totalItems += core.total + ai.total;
    scoredItems += core.scored + ai.scored;

    for (const item of dim.items) {
      const ans = answers[item.id];
      if (!ans || ans.score === null) {
        missingItems.push({
          dimensionId: dim.id,
          dimensionNumber: dim.number,
          dimensionName: dim.name,
          itemId: item.id,
          component: item.component,
          set: item.set,
        });
      }
    }

    let dimensionScore: number | null = null;
    if (hasCore) {
      if (core.mean !== null && ai.mean !== null) {
        dimensionScore = Math.min(core.mean, ai.mean);
      }
    } else if (ai.mean !== null) {
      dimensionScore = ai.mean;
    }

    const isComplete = dimensionScore !== null;
    const isCritical = criticalSet.has(dim.id);
    const belowThree = dimensionScore !== null && isBelow(dimensionScore, 3);

    dimensions.push({
      dimensionId: dim.id,
      number: dim.number,
      name: dim.name,
      hasCore,
      coreCount: core.total,
      coreScoredCount: core.scored,
      aiCount: ai.total,
      aiScoredCount: ai.scored,
      baseline: hasCore ? core.mean : null,
      aiReadiness: ai.mean,
      dimensionScore,
      isComplete,
      isCritical,
      belowThree,
    });
  }

  const allComplete = dimensions.every((d) => d.isComplete);
  if (!allComplete) {
    return {
      isComplete: false,
      totalItems,
      scoredItems,
      dimensions,
      missingItems,
      average: null,
      lowest: null,
      belowThreeCount: null,
      unconstrainedProfile: "Incomplete",
      profile: "Incomplete",
      gateTriggered: false,
      gateDimensions: [],
    };
  }

  const scores = dimensions.map((d) => d.dimensionScore as number);
  const sum = scores.reduce((acc, v) => acc + v, 0);
  const average = sum / dimensions.length;
  const lowest = Math.min(...scores);
  const belowThreeCount = dimensions.filter((d) => d.belowThree).length;
  const unconstrainedProfile = classifyAverage(average);

  const gateDimensions: GateDimensionRef[] = dimensions
    .filter((d) => d.isCritical && d.belowThree)
    .map((d) => ({
      dimensionId: d.dimensionId,
      number: d.number,
      name: d.name,
      score: d.dimensionScore as number,
    }));

  const gateTriggered =
    gateDimensions.length > 0 &&
    (unconstrainedProfile === "Moderate to strong" ||
      unconstrainedProfile === "Comprehensive");

  const profile: ProfileLabel = gateTriggered ? "Basic" : unconstrainedProfile;

  return {
    isComplete: true,
    totalItems,
    scoredItems,
    dimensions,
    missingItems,
    average,
    lowest,
    belowThreeCount,
    unconstrainedProfile,
    profile,
    gateTriggered,
    gateDimensions,
  };
}

/**
 * Deterministic FNV-1a 64-bit hash over answers (scores + critical flags)
 * used to detect when AI insights are out of date.
 */
export function computeInputHash(
  answers: AnswersMap,
  criticalDimensionIds: ReadonlySet<string> | readonly string[]
): string {
  const criticalSorted = Array.from(
    criticalDimensionIds instanceof Set
      ? criticalDimensionIds
      : new Set(criticalDimensionIds)
  ).sort();

  const answerPairs = FRAMEWORK.dimensions.flatMap((d) =>
    d.items.map((item) => `${item.id}:${answers[item.id]?.score ?? "null"}`)
  );

  const canonical = `${FRAMEWORK.frameworkId}@${FRAMEWORK.frameworkVersion}|c:${criticalSorted.join(",")}|a:${answerPairs.join(",")}`;

  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  for (let i = 0; i < canonical.length; i += 1) {
    hash ^= BigInt(canonical.charCodeAt(i));
    hash = (hash * prime) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, "0");
}
