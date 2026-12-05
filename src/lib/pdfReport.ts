import { DIMENSION_BY_ID, FRAMEWORK } from "./framework";
import { buildRuleBasedSummary } from "./ruleSummary";
import {
  computeInputHash,
  formatBaseline,
  formatScore,
  type AnswersMap,
  type AssessmentScoreResult,
} from "./scoring";
import type { AssessmentDetails } from "./storage";
import type { SavedInsights } from "./insightsSchema";

async function fetchLogoDataUrl(): Promise<string | null> {
  try {
    const res = await fetch("/TS_logo_black_yellow.png");
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () =>
        resolve(typeof reader.result === "string" ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

function getPdfBandFill(score: number | null): string | undefined {
  if (score === null) return undefined;
  if (score < 2 - 1e-9) return "#fee2e2";
  if (score < 3 - 1e-9) return "#fef3c7";
  if (score < 4 - 1e-9) return "#dbeafe";
  return "#dcfce7";
}

function buildInsightsSection(
  scores: AssessmentScoreResult,
  answers: AnswersMap,
  critical: string[],
  insights: SavedInsights | null
) {
  const ruleSummary = buildRuleBasedSummary(scores, answers);

  if (!insights) {
    return [
      { text: "4. Insights (Rule-based summary)", style: "h2", pageBreak: "before" },
      {
        text: "Source: Deterministic rule-based summary (AI insights were not used).",
        style: "meta",
        margin: [0, 0, 0, 8],
      },
      { text: ruleSummary.headline, margin: [0, 0, 0, 8] },
      ...(ruleSummary.priorityDimensions.length > 0
        ? [
            {
              ul: ruleSummary.priorityDimensions.map(
                (p) => `${p.number}. ${p.name} (${p.score}): ${p.reason}`
              ),
              margin: [0, 0, 0, 12],
            },
          ]
        : []),
    ];
  }

  const currentHash = computeInputHash(answers, critical);
  const staleNote =
    insights.inputHash !== currentHash
      ? " (Out of date: assessment answers or critical flags changed since generation)"
      : "";

  const originLabel =
    insights.provenance === "api"
      ? "AI-generated: review before use"
      : "Imported from file: origin not verified";

  const content = insights.content;
  return [
    { text: "4. Insights", style: "h2", pageBreak: "before" },
    {
      text: `${originLabel} | Model: ${insights.model}${staleNote}`,
      style: insights.provenance === "api" ? "aiBanner" : "warnBanner",
      margin: [0, 0, 0, 10],
    },
    { text: "Executive summary", style: "h3" },
    { text: content.executiveSummary, margin: [0, 0, 0, 10] },
    { text: "Top risks", style: "h3" },
    content.topRisks.length > 0
      ? {
          ul: content.topRisks.map((r) => {
            const dim = DIMENSION_BY_ID.get(r.dimensionId);
            return `[${dim ? `${dim.number}. ${dim.name}` : r.dimensionId}] ${r.title}: ${r.whyItMatters}`;
          }),
          margin: [0, 0, 0, 10],
        }
      : { text: "None listed.", style: "meta", margin: [0, 0, 0, 10] },
    { text: "Prioritised actions", style: "h3" },
    content.priorityActions.length > 0
      ? {
          table: {
            headerRows: 1,
            dontBreakRows: true,
            widths: [70, "*", 95, "*"],
            body: [
              [
                { text: "Horizon", style: "tableHeader" },
                { text: "Action", style: "tableHeader" },
                { text: "Dimension", style: "tableHeader" },
                { text: "Evidence of completion", style: "tableHeader" },
              ],
              ...content.priorityActions.map((a, idx) => {
                const dim = DIMENSION_BY_ID.get(a.dimensionId);
                const fillColor = idx % 2 === 1 ? "#f4f6f9" : undefined;
                return [
                  { text: a.horizon, fillColor },
                  { text: a.action, fillColor },
                  {
                    text: dim ? `${dim.number}. ${dim.name}` : a.dimensionId,
                    fillColor,
                  },
                  { text: a.evidenceOfCompletion, fillColor },
                ];
              }),
            ],
          },
          margin: [0, 0, 0, 10],
        }
      : { text: "None listed.", style: "meta", margin: [0, 0, 0, 10] },
    { text: "Strengths", style: "h3" },
    content.strengths.length > 0
      ? { ul: content.strengths, margin: [0, 0, 0, 10] }
      : { text: "None listed.", style: "meta", margin: [0, 0, 0, 10] },
    { text: "Board questions", style: "h3" },
    content.boardQuestions.length > 0
      ? { ul: content.boardQuestions, margin: [0, 0, 0, 10] }
      : { text: "None listed.", style: "meta", margin: [0, 0, 0, 10] },
  ];
}

export async function generateAssessmentPdf(params: {
  details: AssessmentDetails;
  critical: string[];
  answers: AnswersMap;
  scores: AssessmentScoreResult;
  insights: SavedInsights | null;
}): Promise<void> {
  const { details, critical, answers, scores, insights } = params;

  const [pdfMakeModule, pdfFontsModule, logoDataUrl] = await Promise.all([
    import("pdfmake/build/pdfmake"),
    import("pdfmake/build/vfs_fonts"),
    fetchLogoDataUrl(),
  ]);

  const pdfMake = (pdfMakeModule.default ?? pdfMakeModule) as unknown as {
    addVirtualFileSystem?: (vfs: Record<string, string>) => void;
    vfs?: Record<string, string>;
    createPdf: (docDefinition: Record<string, unknown>) => {
      download: (filename: string) => void;
    };
  };
  const vfs = (pdfFontsModule.default ?? pdfFontsModule) as Record<
    string,
    string
  >;

  if (typeof pdfMake.addVirtualFileSystem === "function") {
    pdfMake.addVirtualFileSystem(vfs);
  } else {
    pdfMake.vfs = vfs;
  }

  const ruleSummary = buildRuleBasedSummary(scores, answers);
  const orgLabel = details.organisation.trim() || "Unnamed organisation";
  const slug = (details.organisation.trim() || "assessment")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  const dateStr =
    details.assessmentDate.trim() || new Date().toISOString().slice(0, 10);
  const filename = `completeness-report-${slug || "assessment"}-${dateStr}.pdf`;

  const docDefinition: Record<string, unknown> = {
    pageSize: "A4",
    pageMargins: [40, 56, 40, 52],
    header: (currentPage: number) =>
      currentPage === 1
        ? null
        : {
            columns: [
              {
                text: `${FRAMEWORK.title} (${orgLabel})`,
                style: "headerFooter",
              },
              {
                text: scores.isComplete ? "" : "INCOMPLETE",
                alignment: "right",
                color: "#991b1b",
                bold: true,
                fontSize: 8,
              },
            ],
            margin: [40, 20, 40, 0],
          },
    footer: (currentPage: number, pageCount: number) => ({
      columns: [
        {
          text: `Framework ${FRAMEWORK.frameworkId} v${FRAMEWORK.frameworkVersion}`,
          style: "headerFooter",
        },
        {
          text: `Page ${currentPage} of ${pageCount}`,
          alignment: "right",
          style: "headerFooter",
        },
      ],
      margin: [40, 16, 40, 0],
    }),
    content: [
      // 1. Cover
      ...(logoDataUrl
        ? [{ image: logoDataUrl, width: 170, margin: [0, 0, 0, 24] }]
        : [
            {
              text: "Tactics Solutions",
              fontSize: 18,
              bold: true,
              color: "#002060",
              margin: [0, 0, 0, 24],
            },
          ]),
      { text: FRAMEWORK.title, style: "coverTitle" },
      {
        text: `Completeness Assessment Report (v${FRAMEWORK.frameworkVersion})`,
        style: "coverSubtitle",
        margin: [0, 4, 0, 20],
      },
      ...(!scores.isComplete
        ? [
            {
              text: "INCOMPLETE ASSESSMENT: Not all items have been scored.",
              color: "#991b1b",
              bold: true,
              fontSize: 12,
              margin: [0, 0, 0, 16],
            },
          ]
        : []),
      {
        table: {
          widths: [140, "*"],
          body: [
            [{ text: "Organisation", bold: true }, orgLabel],
            [
              { text: "Assessor", bold: true },
              details.assessor.trim() || "Not specified",
            ],
            [{ text: "Assessment date", bold: true }, dateStr],
            [
              { text: "Items scored", bold: true },
              `${scores.scoredItems} of ${scores.totalItems}`,
            ],
          ],
        },
        layout: "lightHorizontalLines",
        margin: [0, 0, 0, 24],
      },

      // 2. Executive summary
      { text: "2. Executive summary", style: "h2", pageBreak: "before" },
      {
        table: {
          widths: ["*", "*", "*", "*"],
          body: [
            [
              { text: "Profile", style: "tableHeader" },
              { text: "Average score", style: "tableHeader" },
              { text: "Lowest dimension", style: "tableHeader" },
              { text: "Dimensions < 3.00", style: "tableHeader" },
            ],
            [
              { text: scores.profile, bold: true },
              { text: formatScore(scores.average), bold: true },
              { text: formatScore(scores.lowest), bold: true },
              {
                text:
                  scores.belowThreeCount === null
                    ? "Incomplete"
                    : String(scores.belowThreeCount),
                bold: true,
              },
            ],
          ],
        },
        margin: [0, 0, 0, 12],
      },
      ...(scores.gateTriggered
        ? [
            {
              text: `Criticality gate applied: Unweighted average (${formatScore(
                scores.average
              )}) would qualify as "${scores.unconstrainedProfile}", but the profile is capped at "Basic" because critical dimension(s) scored below 3.00: ${scores.gateDimensions
                .map((g) => `${g.number}. ${g.name} (${formatScore(g.score)})`)
                .join(", ")}.`,
              color: "#92400e",
              bold: true,
              margin: [0, 0, 0, 12],
            },
          ]
        : [
            {
              text: scores.isComplete
                ? "Criticality gate: Not triggered."
                : "Criticality gate: Cannot be evaluated until all items are scored.",
              style: "meta",
              margin: [0, 0, 0, 12],
            },
          ]),

      // 3. Heatmap table of all 13 dimensions
      { text: "3. Dimension heatmap", style: "h2" },
      {
        table: {
          headerRows: 1,
          dontBreakRows: true,
          widths: ["*", 52, 72, 72, 78],
          body: [
            [
              { text: "Dimension", style: "tableHeader" },
              { text: "Critical", style: "tableHeader" },
              { text: "Core baseline", style: "tableHeader" },
              { text: "AI readiness", style: "tableHeader" },
              { text: "Dimension score", style: "tableHeader" },
            ],
            ...scores.dimensions.map((d, idx) => {
              const rowBg = idx % 2 === 1 ? "#f4f6f9" : undefined;
              return [
                { text: `${d.number}. ${d.name}`, fillColor: rowBg },
                { text: d.isCritical ? "Yes" : "No", fillColor: rowBg },
                {
                  text: formatBaseline(d),
                  alignment: "center",
                  fillColor: d.hasCore ? getPdfBandFill(d.baseline) ?? rowBg : rowBg,
                },
                {
                  text: formatScore(d.aiReadiness),
                  alignment: "center",
                  fillColor: getPdfBandFill(d.aiReadiness) ?? rowBg,
                },
                {
                  text: formatScore(d.dimensionScore),
                  alignment: "center",
                  bold: true,
                  fillColor: getPdfBandFill(d.dimensionScore) ?? rowBg,
                },
              ];
            }),
          ],
        },
        margin: [0, 0, 0, 12],
      },

      // 4. Insights
      ...buildInsightsSection(scores, answers, critical, insights),

      // 5. Weakest items with notes
      { text: "5. Weakest items (scored 1 or 2)", style: "h2", pageBreak: "before" },
      ruleSummary.weakItems.length === 0
        ? { text: "No items were scored 1 or 2.", style: "meta", margin: [0, 0, 0, 12] }
        : {
            table: {
              headerRows: 1,
              dontBreakRows: true,
              widths: [35, 110, "*", "*"],
              body: [
                [
                  { text: "Score", style: "tableHeader" },
                  { text: "Dimension & Item", style: "tableHeader" },
                  { text: "Question", style: "tableHeader" },
                  { text: "Evidence and notes", style: "tableHeader" },
                ],
                ...ruleSummary.weakItems.map((w, idx) => {
                  const fillColor = idx % 2 === 1 ? "#f4f6f9" : undefined;
                  return [
                    { text: `${w.score}/5`, bold: true, alignment: "center", fillColor },
                    {
                      text: `${w.dimensionNumber}. ${w.dimensionName}\n${w.component} (${w.set === "ai" ? "AI" : "Core"})`,
                      fillColor,
                    },
                    { text: w.question, fillColor },
                    { text: w.notes.trim() || "None", fillColor },
                  ];
                }),
              ],
            },
            margin: [0, 0, 0, 12],
          },

      // 6. Appendix: every item with score and notes
      { text: "6. Appendix: All assessment items", style: "h2", pageBreak: "before" },
      {
        table: {
          headerRows: 1,
          dontBreakRows: true,
          widths: [95, 42, 36, "*", 115],
          body: [
            [
              { text: "Dimension", style: "tableHeader" },
              { text: "Set", style: "tableHeader" },
              { text: "Score", style: "tableHeader" },
              { text: "Component & Question", style: "tableHeader" },
              { text: "Evidence and notes", style: "tableHeader" },
            ],
            ...FRAMEWORK.dimensions.flatMap((dim) =>
              dim.items.map((item, idx) => {
                const ans = answers[item.id];
                const fillColor = idx % 2 === 1 ? "#f4f6f9" : undefined;
                return [
                  { text: `${dim.number}. ${dim.name}`, fillColor },
                  { text: item.set === "ai" ? "AI" : "Core", fillColor },
                  {
                    text: ans?.score != null ? String(ans.score) : "n/a",
                    alignment: "center",
                    fillColor,
                  },
                  {
                    text: `${item.component}: ${item.question}`,
                    fillColor,
                  },
                  { text: ans?.notes?.trim() || "", fillColor },
                ];
              })
            ),
          ],
        },
        margin: [0, 0, 0, 14],
      },

      // 7. Method and limitations
      { text: "7. Method and limitations", style: "h2", pageBreak: "before" },
      {
        ul: [
          "Each item is scored from 1 (Minimal) to 5 (Comprehensive). Within each dimension, Core baseline is the mean of Core items and AI readiness is the mean of AI items. Both sets must be fully scored before a dimension score is calculated.",
          "Dimension score equals the lower (minimum) of Core baseline and AI readiness. Dimension 13 (AI Governance and Agent Security) has no Core items, so its score equals AI readiness.",
          "The overall average is the arithmetic mean of all 13 dimension scores without intermediate rounding: High risk (< 2.00), Basic (< 3.00), Moderate to strong (< 4.00), Comprehensive (>= 4.00).",
          "Criticality gate: if any dimension marked critical scores below 3.00, the overall profile cannot exceed Basic (High risk remains High risk).",
          "Limitations: This score is a management aid based on self-assessment. It is not a measure of breach probability, a penetration test, or proof of compliance with any law, regulation or standard.",
        ],
      },
    ],
    styles: {
      coverTitle: { fontSize: 22, bold: true, color: "#002060" },
      coverSubtitle: { fontSize: 13, color: "#374151" },
      h2: {
        fontSize: 14,
        bold: true,
        color: "#002060",
        margin: [0, 8, 0, 8],
      },
      h3: {
        fontSize: 11,
        bold: true,
        color: "#002060",
        margin: [0, 6, 0, 4],
      },
      meta: { fontSize: 9, color: "#525f73" },
      aiBanner: {
        fontSize: 9.5,
        bold: true,
        color: "#137333",
      },
      warnBanner: {
        fontSize: 9.5,
        bold: true,
        color: "#92400e",
      },
      tableHeader: {
        bold: true,
        fontSize: 9,
        color: "#ffffff",
        fillColor: "#002060",
      },
      headerFooter: { fontSize: 8, color: "#64748b" },
    },
    defaultStyle: {
      font: "Roboto",
      fontSize: 9.5,
      lineHeight: 1.35,
    },
  };

  pdfMake.createPdf(docDefinition).download(filename);
}
