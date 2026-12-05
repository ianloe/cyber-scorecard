import { useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { FRAMEWORK } from "../lib/framework";

interface StartScreenProps {
  hasSavedDraft: boolean;
  keepDraft: boolean;
  loadError: string | null;
  versionNotice: string | null;
  onToggleKeepDraft: (enabled: boolean) => void;
  onNewAssessment: () => void;
  onContinueDraft: () => void;
  onFileSelected: (file: File) => void;
}

export function StartScreen({
  hasSavedDraft,
  keepDraft,
  loadError,
  versionNotice,
  onToggleKeepDraft,
  onNewAssessment,
  onContinueDraft,
  onFileSelected,
}: StartScreenProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) {
      onFileSelected(file);
    }
    e.target.value = "";
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      onFileSelected(file);
    }
  }

  return (
    <section aria-labelledby="start-heading">
      <div className="card">
        <h1 id="start-heading">{FRAMEWORK.title}</h1>
        <p className="muted">
          Framework version {FRAMEWORK.frameworkVersion} ({FRAMEWORK.dimensions.length} dimensions, Core and AI readiness).
        </p>

        <p>
          This self-assessment measures the completeness of your cybersecurity
          defence across 13 domains, combining traditional controls with AI and
          agentic security readiness. Score each item from 1 to 5, record
          supporting evidence, and generate a board-ready PDF report.
        </p>

        <div className="alert" role="note">
          <strong>Privacy notice:</strong> Your assessment answers,
          organisation name, assessor details, notes, and PDF export stay
          entirely in your browser. By default, a draft (including evidence
          notes) is autosaved unencrypted to <code>localStorage</code> in this
          browser and will remain on shared machines unless you clear it or
          switch off draft saving below. Nothing is sent to a server unless you
          explicitly opt in to AI-generated insights on the Results screen.
        </div>

        <label
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "0.5rem",
            marginBottom: "0.75rem",
            cursor: "pointer",
            fontWeight: 600,
            fontSize: "0.92rem",
          }}
        >
          <input
            type="checkbox"
            checked={keepDraft}
            onChange={(e) => onToggleKeepDraft(e.target.checked)}
          />
          <span>Keep a draft in this browser (unencrypted localStorage)</span>
        </label>

        {loadError && (
          <div className="alert alert-danger" role="alert">
            <strong>Could not load file:</strong> {loadError}
          </div>
        )}

        {versionNotice && (
          <div className="alert alert-warn" role="status">
            <strong>Version notice:</strong> {versionNotice}
          </div>
        )}

        <div className="button-row spacer-top">
          <button
            type="button"
            className="btn btn-primary"
            onClick={onNewAssessment}
          >
            New assessment
          </button>

          {hasSavedDraft && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onContinueDraft}
            >
              Continue saved draft
            </button>
          )}
        </div>
      </div>

      <div className="card">
        <h2>Load saved assessment</h2>
        <p className="muted">
          Upload a previously exported JSON file (maximum 1 MB). All scores are
          recalculated deterministically on load.
        </p>

        <div
          className={`dropzone${isDragging ? " is-dragging" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
        >
          <p style={{ marginTop: 0 }}>
            Drag and drop a saved <code>.json</code> assessment file here, or
            choose a file from your device.
          </p>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleFileChange}
            style={{ display: "none" }}
            aria-label="Choose saved assessment JSON file"
          />
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => fileInputRef.current?.click()}
          >
            Choose JSON file
          </button>
        </div>
      </div>
    </section>
  );
}
