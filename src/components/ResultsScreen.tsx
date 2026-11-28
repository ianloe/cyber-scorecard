import type { ReactNode } from "react";
import { DIMENSION_BY_ID } from "../lib/framework";
import { buildRuleBasedSummary } from "../lib/ruleSummary";
import {
  formatBaseline,
  formatScore,
  type AnswersMap,
  type AssessmentScoreResult,
} from "../lib/scoring";
import type { AssessmentDetails } from "../lib/storage";

interface ResultsScreenProps {
  details: AssessmentDetails;
  answers: AnswersMap;
  scores: AssessmentScoreResult;
  insightsSlot: ReactNode;
  onJumpToItem: (dimensionIndex: number, itemId: string) => void;
  onBackToAssessment: () => void;
  onSaveJson: () => void;
  onDownloadPdf: () => void;
  isGeneratingPdf: boolean;
}

function getBandClass(score: number | null): string {
  if (score === null) return "";
  if (score < 2 - 1e-9) return "band-high-risk";
  if (score < 3 - 1e-9) return "band-basic";
  if (score < 4 - 1e-9) return "band-moderate";
  return "band-comprehensive";
}

export function ResultsScreen({
  details,
  answers,
  scores,
  insightsSlot,
  onJumpToItem,
  onBackToAssessment,
  onSaveJson,
  onDownloadPdf,
  isGeneratingPdf,
}: ResultsScreenProps) {
  const ruleSummary = buildRuleBasedSummary(scores, answers);

  return (
    <section aria-labelledby="results-heading">
      <div className="card">
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            gap: "1rem",
            flexWrap: "wrap",
          }}
        >
          <div>
            <h1 id="results-heading" style={{ marginBottom: "0.25rem" }}>
              Assessment results
            </h1>
            <p className="muted" style={{ margin: 0 }}>
              {details.organisation || "Unnamed organisation"}
              {details.assessor ? ` | Assessor: ${details.assessor}` : ""}
              {details.assessmentDate ? ` | Date: ${details.assessmentDate}` : ""}
            </p>
          </div>

          <div className="button-row">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onBackToAssessment}
            >
              Edit answers
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onSaveJson}
            >
              Save JSON
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={onDownloadPdf}
              disabled={isGeneratingPdf}
            >
              {isGeneratingPdf ? "Generating PDF..." : "Download PDF"}
            </button>
          </div>
        </div>

        <div className="kpi-grid spacer-top">
          <div className="kpi-card">
            <div className="kpi-label">Overall profile</div>
            <div className="kpi-value">{scores.profile}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Average score</div>
            <div className="kpi-value">{formatScore(scores.average)}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Lowest dimension</div>
            <div className="kpi-value">{formatScore(scores.lowest)}</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Dimensions below 3.00</div>
            <div className="kpi-value">
              {scores.belowThreeCount === null
                ? "Incomplete"
                : scores.belowThreeCount}
            </div>
          </div>
        </div>

        {scores.gateTriggered && (
          <div className="alert alert-warn" role="status">
            <strong>Criticality gate applied:</strong> The unweighted average (
            {formatScore(scores.average)}) would place this assessment in{" "}
            <strong>{scores.unconstrainedProfile}</strong>, but the profile is
            capped at <strong>Basic</strong> because the following critical
            dimension(s) scored below 3.00:{" "}
            {scores.gateDimensions
              .map(
                (g) => `${g.number}. ${g.name} (${formatScore(g.score)})`
              )
              .join(", ")}
            .
          </div>
        )}

        {!scores.isComplete && (
          <div className="alert alert-warn" role="status">
            <strong>
              Assessment incomplete ({scores.missingItems.length} item(s)
              unanswered):
            </strong>{" "}
            Complete every item to calculate the overall average, lowest score
            and profile.
            <ul style={{ marginBottom: 0, paddingLeft: "1.25rem" }}>
              {scores.missingItems.slice(0, 15).map((m) => (
                <li key={m.itemId}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    style={{ margin: "0.2rem 0" }}
                    onClick={() =>
                      onJumpToItem(m.dimensionNumber - 1, m.itemId)
                    }
                  >
                    {m.dimensionNumber}. {m.dimensionName}: {m.component} (
                    {m.set === "ai" ? "AI readiness" : "Core"})
                  </button>
                </li>
              ))}
              {scores.missingItems.length > 15 && (
                <li className="muted">
                  And {scores.missingItems.length - 15} more unanswered
                  item(s).
                </li>
              )}
            </ul>
          </div>
        )}
      </div>

      <div className="card">
        <div
          tabIndex={0}
          role="region"
          aria-labelledby="heatmap-caption"
          className="table-wrapper"
        >
          <table className="score-table">
            <caption id="heatmap-caption">
              Dimension score heatmap (dimension score = min of Core baseline and
              AI readiness)
            </caption>
            <thead>
              <tr>
                <th scope="col">Dimension</th>
                <th scope="col">Critical</th>
                <th scope="col">Core baseline</th>
                <th scope="col">AI readiness</th>
                <th scope="col">Dimension score</th>
              </tr>
            </thead>
            <tbody>
              {scores.dimensions.map((d) => (
                <tr key={d.dimensionId}>
                  <th scope="row">
                    {d.number}. {d.name}
                  </th>
                  <td data-label="Critical">
                    {d.isCritical ? (
                      <span className="badge badge-critical">Critical</span>
                    ) : (
                      "No"
                    )}
                  </td>
                  <td data-label="Core baseline">
                    {d.hasCore ? (
                      <span className={`cell-score ${getBandClass(d.baseline)}`}>
                        {formatBaseline(d)}
                      </span>
                    ) : (
                      "n/a"
                    )}
                  </td>
                  <td data-label="AI readiness">
                    <span
                      className={`cell-score ${getBandClass(d.aiReadiness)}`}
                    >
                      {formatScore(d.aiReadiness)}
                    </span>
                  </td>
                  <td data-label="Dimension score">
                    <span
                      className={`cell-score ${getBandClass(d.dimensionScore)}`}
                    >
                      {formatScore(d.dimensionScore)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <h2>Rule-based summary</h2>
        <p>{ruleSummary.headline}</p>
        {ruleSummary.priorityDimensions.length > 0 && (
          <ul>
            {ruleSummary.priorityDimensions.map((p) => (
              <li key={p.dimensionId}>
                <strong>
                  {p.number}. {p.name} ({p.score}):
                </strong>{" "}
                {p.reason}
              </li>
            ))}
          </ul>
        )}
      </div>

      {insightsSlot}

      <div className="card">
        <h2>Weakest items (scored 1 or 2)</h2>
        {ruleSummary.weakItems.length === 0 ? (
          <p className="muted">No items are currently scored 1 or 2.</p>
        ) : (
          <ul style={{ paddingLeft: "1.2rem" }}>
            {ruleSummary.weakItems.map((item) => {
              const dim = DIMENSION_BY_ID.get(item.dimensionId);
              return (
                <li key={item.itemId} style={{ marginBottom: "0.75rem" }}>
                  <div>
                    <strong>
                      [{item.score}/5] {item.dimensionNumber}.{" "}
                      {dim?.name ?? item.dimensionName}: {item.component}
                    </strong>{" "}
                    <span
                      className={`badge ${
                        item.set === "ai" ? "badge-ai" : "badge-core"
                      }`}
                    >
                      {item.set === "ai" ? "AI readiness" : "Core"}
                    </span>
                  </div>
                  <div>{item.question}</div>
                  {item.notes.trim() && (
                    <div className="muted" style={{ fontSize: "0.88rem" }}>
                      Notes: {item.notes}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
