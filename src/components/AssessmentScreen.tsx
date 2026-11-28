import { useEffect } from "react";
import { FRAMEWORK, type FrameworkItem } from "../lib/framework";
import type { AnswersMap, ScoreValue } from "../lib/scoring";

interface AssessmentScreenProps {
  stepIndex: number;
  answers: AnswersMap;
  critical: string[];
  highlightedItemId: string | null;
  onSelectStep: (index: number) => void;
  onChangeScore: (itemId: string, score: ScoreValue | null) => void;
  onChangeNotes: (itemId: string, notes: string) => void;
  onBackToDetails: () => void;
  onFinishToResults: () => void;
}

const SCALE_VALUES: readonly ScoreValue[] = [1, 2, 3, 4, 5];

export function AssessmentScreen({
  stepIndex,
  answers,
  critical,
  highlightedItemId,
  onSelectStep,
  onChangeScore,
  onChangeNotes,
  onBackToDetails,
  onFinishToResults,
}: AssessmentScreenProps) {
  const dimension = FRAMEWORK.dimensions[stepIndex];
  const criticalSet = new Set(critical);
  const coreItems = dimension.items.filter((item) => item.set === "core");
  const aiItems = dimension.items.filter((item) => item.set === "ai");

  const totalItems = FRAMEWORK.dimensions.reduce(
    (sum, d) => sum + d.items.length,
    0
  );
  const totalScored = FRAMEWORK.dimensions.reduce(
    (sum, d) =>
      sum + d.items.filter((i) => answers[i.id]?.score != null).length,
    0
  );

  useEffect(() => {
    if (highlightedItemId) {
      const el = document.getElementById(`item-${highlightedItemId}`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      return;
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [highlightedItemId, stepIndex]);

  function renderItem(item: FrameworkItem) {
    const ans = answers[item.id] ?? { score: null, notes: "" };
    const isHighlighted = highlightedItemId === item.id;
    const notesId = `notes-${item.id}`;
    const groupLabelId = `question-${item.id}`;

    return (
      <article
        key={item.id}
        id={`item-${item.id}`}
        className={`question-card${isHighlighted ? " is-highlighted" : ""}`}
      >
        <div className="question-meta">
          <span className="question-component">{item.component}</span>
          <span
            className={`badge ${item.set === "ai" ? "badge-ai" : "badge-core"}`}
          >
            {item.set === "ai" ? "AI readiness" : "Core"}
          </span>
        </div>

        <p id={groupLabelId} className="question-text">
          {item.question}
        </p>

        <div
          role="radiogroup"
          aria-labelledby={groupLabelId}
          className="rating-group"
        >
          {SCALE_VALUES.map((val) => {
            const selected = ans.score === val;
            const scaleText =
              FRAMEWORK.scale[String(val) as keyof typeof FRAMEWORK.scale];
            const [labelTitle, ...rest] = scaleText.split(":");
            const desc = rest.join(":").trim();

            return (
              <label
                key={val}
                className={`rating-option${selected ? " is-selected" : ""}`}
              >
                <input
                  type="radio"
                  name={`score-${item.id}`}
                  value={val}
                  checked={selected}
                  onChange={() => onChangeScore(item.id, val)}
                />
                <span className="rating-num">
                  {val}: {labelTitle}
                </span>
                <span className="rating-desc">{desc}</span>
              </label>
            );
          })}
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-end",
            gap: "0.75rem",
            flexWrap: "wrap",
          }}
        >
          <div className="field" style={{ flex: 1, minWidth: "240px" }}>
            <label htmlFor={notesId}>Evidence and notes</label>
            <textarea
              id={notesId}
              className="textarea"
              maxLength={4000}
              value={ans.notes}
              onChange={(e) => onChangeNotes(item.id, e.target.value)}
              placeholder="Optional evidence, control owners, links or caveats"
            />
          </div>

          {ans.score !== null && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onChangeScore(item.id, null)}
            >
              Clear score
            </button>
          )}
        </div>
      </article>
    );
  }

  return (
    <section aria-labelledby="dimension-heading">
      <div className="card">
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "0.75rem",
            flexWrap: "wrap",
            marginBottom: "0.75rem",
          }}
        >
          <div>
            <strong>
              Overall progress: {totalScored} of {totalItems} items scored
            </strong>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onFinishToResults}
          >
            View results
          </button>
        </div>

        <nav aria-label="Dimensions" className="step-pills">
          {FRAMEWORK.dimensions.map((d, idx) => {
            const scored = d.items.filter(
              (i) => answers[i.id]?.score != null
            ).length;
            const complete = scored === d.items.length;
            const active = idx === stepIndex;
            return (
              <button
                key={d.id}
                type="button"
                className={`step-pill${active ? " is-active" : ""}${
                  complete ? " is-done" : ""
                }`}
                onClick={() => onSelectStep(idx)}
                aria-current={active ? "step" : undefined}
              >
                <span>{d.number}.</span>
                <span>
                  {scored}/{d.items.length}
                </span>
              </button>
            );
          })}
        </nav>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.65rem",
            flexWrap: "wrap",
          }}
        >
          <h1 id="dimension-heading" style={{ marginBottom: 0 }}>
            {dimension.number}. {dimension.name}
          </h1>
          {criticalSet.has(dimension.id) && (
            <span className="badge badge-critical">Critical</span>
          )}
        </div>

        {coreItems.length > 0 ? (
          <>
            <h2 className="section-heading">Core ({coreItems.length})</h2>
            {coreItems.map(renderItem)}
          </>
        ) : (
          <div className="alert spacer-top" role="note">
            Dimension 13 has no Core items. Its score is determined solely by AI
            readiness.
          </div>
        )}

        <h2 className="section-heading is-ai">
          AI readiness ({aiItems.length})
        </h2>
        {aiItems.map(renderItem)}

        <div
          className="button-row spacer-top"
          style={{ justifyContent: "space-between" }}
        >
          <div className="button-row">
            {stepIndex === 0 ? (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={onBackToDetails}
              >
                Back to details
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => onSelectStep(stepIndex - 1)}
              >
                Previous dimension
              </button>
            )}
          </div>

          <div className="button-row">
            {stepIndex < FRAMEWORK.dimensions.length - 1 ? (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onSelectStep(stepIndex + 1)}
              >
                Next dimension
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                onClick={onFinishToResults}
              >
                View results
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
