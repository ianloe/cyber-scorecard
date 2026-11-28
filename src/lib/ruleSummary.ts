import { FRAMEWORK } from "./framework";
import {
  formatScore,
  type AnswersMap,
  type AssessmentScoreResult,
} from "./scoring";

export interface WeakItemEntry {
  dimensionId: string;
  dimensionNumber: number;
  dimensionName: string;
  itemId: string;
  set: "core" | "ai";
  component: string;
  question: string;
  score: 1 | 2;
  notes: string;
}

export interface RuleBasedSummary {
  headline: string;
  priorityDimensions: Array<{
    dimensionId: string;
    number: number;
    name: string;
    score: string;
    reason: string;
  }>;
  weakItems: WeakItemEntry[];
}

export function collectWeakItems(answers: AnswersMap): WeakItemEntry[] {
  const weak: WeakItemEntry[] = [];
  for (const dim of FRAMEWORK.dimensions) {
    for (const item of dim.items) {
      const ans = answers[item.id];
      if (ans && (ans.score === 1 || ans.score === 2)) {
        weak.push({
          dimensionId: dim.id,
          dimensionNumber: dim.number,
          dimensionName: dim.name,
          itemId: item.id,
          set: item.set,
          component: item.component,
          question: item.question,
          score: ans.score,
          notes: ans.notes,
        });
      }
    }
  }
  weak.sort((a, b) => a.score - b.score || a.dimensionNumber - b.dimensionNumber);
  return weak;
}

export function buildRuleBasedSummary(
  scores: AssessmentScoreResult,
  answers: AnswersMap
): RuleBasedSummary {
  const weakItems = collectWeakItems(answers);

  if (!scores.isComplete) {
    return {
      headline: `Assessment incomplete: ${scores.scoredItems} of ${scores.totalItems} items scored. Complete all remaining items to calculate the overall profile.`,
      priorityDimensions: [],
      weakItems,
    };
  }

  const gatedIds = new Set(scores.gateDimensions.map((g) => g.dimensionId));
  const priorityDimensions: RuleBasedSummary["priorityDimensions"] = [];

  for (const g of scores.gateDimensions) {
    priorityDimensions.push({
      dimensionId: g.dimensionId,
      number: g.number,
      name: g.name,
      score: formatScore(g.score),
      reason: "Critical dimension scoring below 3.00 (triggers Basic profile gate)",
    });
  }

  const nonGatedSorted = [...scores.dimensions]
    .filter((d) => !gatedIds.has(d.dimensionId) && d.dimensionScore !== null)
    .sort((a, b) => (a.dimensionScore as number) - (b.dimensionScore as number));

  for (const d of nonGatedSorted.slice(0, 5)) {
    if ((d.dimensionScore as number) < 3 || priorityDimensions.length < 3) {
      priorityDimensions.push({
        dimensionId: d.dimensionId,
        number: d.number,
        name: d.name,
        score: formatScore(d.dimensionScore),
        reason:
          (d.dimensionScore as number) < 3
            ? "Lowest-scoring dimension below 3.00"
            : "Lowest-scoring dimension overall",
      });
    }
  }

  const gateNote = scores.gateTriggered
    ? ` The criticality gate capped the profile at Basic because ${scores.gateDimensions
        .map((g) => `${g.number}. ${g.name}`)
        .join(", ")} scored below 3.00.`
    : "";

  const headline = `Overall average is ${formatScore(scores.average)} (${scores.profile}), with ${scores.belowThreeCount ?? 0} dimension(s) below 3.00 and ${weakItems.length} item(s) scored 1 or 2.${gateNote}`;

  return {
    headline,
    priorityDimensions,
    weakItems,
  };
}
