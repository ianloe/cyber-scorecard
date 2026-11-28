import { FRAMEWORK } from "../lib/framework";
import type { AssessmentDetails } from "../lib/storage";

interface DetailsScreenProps {
  details: AssessmentDetails;
  critical: string[];
  onChangeDetails: (next: AssessmentDetails) => void;
  onToggleCritical: (dimensionId: string) => void;
  onBack: () => void;
  onNext: () => void;
}

export function DetailsScreen({
  details,
  critical,
  onChangeDetails,
  onToggleCritical,
  onBack,
  onNext,
}: DetailsScreenProps) {
  const criticalSet = new Set(critical);

  return (
    <section aria-labelledby="details-heading">
      <div className="card">
        <h1 id="details-heading">Assessment details</h1>
        <p className="muted">
          All fields below are optional. They appear on your local PDF cover
          page and in your saved JSON file, and are never sent to AI services.
        </p>

        <div className="form-grid">
          <div className="field">
            <label htmlFor="org-input">Organisation name</label>
            <input
              id="org-input"
              type="text"
              className="input"
              maxLength={200}
              value={details.organisation}
              onChange={(e) =>
                onChangeDetails({ ...details, organisation: e.target.value })
              }
              placeholder="e.g. Tactics Solutions Pte Ltd"
            />
          </div>

          <div className="field">
            <label htmlFor="assessor-input">Assessor</label>
            <input
              id="assessor-input"
              type="text"
              className="input"
              maxLength={200}
              value={details.assessor}
              onChange={(e) =>
                onChangeDetails({ ...details, assessor: e.target.value })
              }
              placeholder="Name or team"
            />
          </div>

          <div className="field">
            <label htmlFor="date-input">Assessment date</label>
            <input
              id="date-input"
              type="date"
              className="input"
              value={details.assessmentDate}
              onChange={(e) =>
                onChangeDetails({ ...details, assessmentDate: e.target.value })
              }
            />
          </div>
        </div>
      </div>

      <div className="card">
        <h2>Criticality gating</h2>
        <p className="muted">
          Mark any dimensions that are critical to your business. If any
          critical dimension scores below 3.00, the overall profile cannot
          exceed Basic (High risk remains High risk).
        </p>

        <div className="critical-grid">
          {FRAMEWORK.dimensions.map((dim) => {
            const checked = criticalSet.has(dim.id);
            const inputId = `critical-${dim.id}`;
            return (
              <label key={dim.id} htmlFor={inputId} className="critical-item">
                <span>
                  <strong>
                    {dim.number}. {dim.name}
                  </strong>
                </span>
                <input
                  id={inputId}
                  type="checkbox"
                  checked={checked}
                  onChange={() => onToggleCritical(dim.id)}
                />
              </label>
            );
          })}
        </div>

        <div
          className="button-row spacer-top"
          style={{ justifyContent: "space-between" }}
        >
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onBack}
          >
            Back to start
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={onNext}
          >
            Start assessment
          </button>
        </div>
      </div>
    </section>
  );
}
