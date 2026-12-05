import { useEffect, useMemo, useState } from "react";
import { AssessmentScreen } from "./components/AssessmentScreen";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { DetailsScreen } from "./components/DetailsScreen";
import { InsightsPanel } from "./components/InsightsPanel";
import { ResultsScreen } from "./components/ResultsScreen";
import { StartScreen } from "./components/StartScreen";
import { ThemeToggle } from "./components/ThemeToggle";
import { FRAMEWORK } from "./lib/framework";
import type { SavedInsights } from "./lib/insightsSchema";
import { generateAssessmentPdf } from "./lib/pdfReport";
import { calculateScores, type ScoreValue } from "./lib/scoring";
import {
  MAX_UPLOAD_BYTES,
  buildDownloadFilename,
  buildExportPayload,
  clearDraftFromLocalStorage,
  createEmptyState,
  getDraftEnabled,
  loadDraftFromLocalStorage,
  parseUntrustedAssessmentJson,
  saveDraftToLocalStorage,
  setDraftEnabled,
  type AssessmentDetails,
  type AssessmentState,
  type LoadAssessmentResult,
} from "./lib/storage";

type Screen = "start" | "details" | "assessment" | "results";

function hasAnyUserData(state: AssessmentState): boolean {
  if (
    state.details.organisation.trim() ||
    state.details.assessor.trim() ||
    state.critical.length > 0 ||
    state.insights !== null
  ) {
    return true;
  }
  return Object.values(state.answers).some(
    (a) => a.score !== null || a.notes.trim().length > 0
  );
}

export function App() {
  const [screen, setScreen] = useState<Screen>("start");
  const [stepIndex, setStepIndex] = useState(0);
  const [highlightedItemId, setHighlightedItemId] = useState<string | null>(
    null
  );
  const [state, setState] = useState<AssessmentState>(() => createEmptyState());
  const [isDirty, setIsDirty] = useState(false);
  const [keepDraft, setKeepDraft] = useState<boolean>(() => getDraftEnabled());
  const [hasSavedDraft, setHasSavedDraft] = useState(
    () => getDraftEnabled() && loadDraftFromLocalStorage() !== null
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const [versionNotice, setVersionNotice] = useState<string | null>(null);
  const [saveWarning, setSaveWarning] = useState<string | null>(null);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);

  const [clearDialogOpen, setClearDialogOpen] = useState(false);
  const [newAssessmentConfirmOpen, setNewAssessmentConfirmOpen] = useState(false);
  const [pendingLoad, setPendingLoad] = useState<LoadAssessmentResult | null>(
    null
  );

  const scores = useMemo(
    () => calculateScores(state.answers, state.critical),
    [state.answers, state.critical]
  );

  // Autosave draft to localStorage whenever state changes on active screens
  useEffect(() => {
    if (!keepDraft) return;
    if (screen === "start" && !isDirty) return;
    if (hasAnyUserData(state)) {
      const saved = saveDraftToLocalStorage(state);
      if (saved) {
        setHasSavedDraft(true);
        setSaveWarning(null);
      } else {
        setSaveWarning(
          "Could not autosave your draft to browser storage (storage full or blocked). Use Save JSON on the Results screen to keep a copy."
        );
      }
    }
  }, [state, screen, isDirty, keepDraft]);

  // Warn before leaving with unsaved changes
  useEffect(() => {
    if (!isDirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isDirty]);

  function applyLoadedResult(result: LoadAssessmentResult) {
    setState(result.state);
    if (keepDraft) {
      const saved = saveDraftToLocalStorage(result.state);
      setHasSavedDraft(saved);
    }
    setIsDirty(false);
    setLoadError(null);
    const notices: string[] = [];
    if (result.versionMismatch) {
      notices.push(
        `Loaded file was saved for framework version ${result.fileVersion} (current is ${FRAMEWORK.frameworkVersion}). ${result.skippedItemIds.length} unknown item(s) were skipped and ${result.unansweredItemIds.length} item(s) are currently unanswered.`
      );
    }
    if (result.invalidDateReplaced) {
      notices.push(
        "The assessment date in the loaded file was invalid (expected YYYY-MM-DD) and was cleared."
      );
    }
    setVersionNotice(notices.length > 0 ? notices.join(" ") : null);
    setScreen("results");
  }

  async function handleFileSelected(file: File) {
    setLoadError(null);
    setVersionNotice(null);

    if (file.size > MAX_UPLOAD_BYTES) {
      setLoadError("File exceeds the 2 MB maximum size limit.");
      return;
    }

    try {
      const text = await file.text();
      const parsed = parseUntrustedAssessmentJson(text, file.size);
      if (!parsed.ok) {
        setLoadError(parsed.error);
        return;
      }

      if (isDirty && hasAnyUserData(state)) {
        setPendingLoad(parsed);
      } else {
        applyLoadedResult(parsed);
      }
    } catch {
      setLoadError("Could not read the selected file.");
    }
  }

  function startFreshAssessment() {
    setLoadError(null);
    setVersionNotice(null);
    setSaveWarning(null);
    setState(createEmptyState());
    setStepIndex(0);
    setHighlightedItemId(null);
    setIsDirty(false);
    setNewAssessmentConfirmOpen(false);
    setScreen("details");
  }

  function handleNewAssessment() {
    if (hasSavedDraft || (isDirty && hasAnyUserData(state))) {
      setNewAssessmentConfirmOpen(true);
      return;
    }
    startFreshAssessment();
  }

  function handleContinueDraft() {
    const draft = loadDraftFromLocalStorage();
    if (!draft) {
      setHasSavedDraft(false);
      return;
    }
    setLoadError(null);
    setVersionNotice(null);
    setState(draft);
    setIsDirty(false);
    setScreen("assessment");
  }

  function handleToggleKeepDraft(enabled: boolean) {
    setKeepDraft(enabled);
    setDraftEnabled(enabled);
    if (!enabled) {
      setHasSavedDraft(false);
    } else if (hasAnyUserData(state)) {
      const saved = saveDraftToLocalStorage(state);
      setHasSavedDraft(saved);
    }
  }

  function handleClearMyData() {
    clearDraftFromLocalStorage();
    setHasSavedDraft(false);
    setState(createEmptyState());
    setIsDirty(false);
    setLoadError(null);
    setVersionNotice(null);
    setClearDialogOpen(false);
    setScreen("start");
  }

  function handleChangeDetails(next: AssessmentDetails) {
    setState((prev) => ({ ...prev, details: next }));
    setIsDirty(true);
  }

  function handleToggleCritical(dimensionId: string) {
    setState((prev) => {
      const exists = prev.critical.includes(dimensionId);
      const critical = exists
        ? prev.critical.filter((id) => id !== dimensionId)
        : [...prev.critical, dimensionId];
      return { ...prev, critical };
    });
    setIsDirty(true);
  }

  function handleChangeScore(itemId: string, score: ScoreValue | null) {
    setState((prev) => ({
      ...prev,
      answers: {
        ...prev.answers,
        [itemId]: {
          score,
          notes: prev.answers[itemId]?.notes ?? "",
        },
      },
    }));
    setIsDirty(true);
  }

  function handleChangeNotes(itemId: string, notes: string) {
    setState((prev) => ({
      ...prev,
      answers: {
        ...prev.answers,
        [itemId]: {
          score: prev.answers[itemId]?.score ?? null,
          notes,
        },
      },
    }));
    setIsDirty(true);
  }

  function handleSaveJson() {
    try {
      const payload = buildExportPayload(state);
      const serialized = JSON.stringify(payload, null, 2);
      const blob = new Blob([serialized], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = buildDownloadFilename(state.details.organisation);
      a.click();
      URL.revokeObjectURL(url);
      setSaveWarning(null);
      setIsDirty(false);
    } catch {
      setSaveWarning("Could not export the assessment JSON file.");
    }
  }

  async function handleDownloadPdf() {
    setIsGeneratingPdf(true);
    try {
      await generateAssessmentPdf({
        details: state.details,
        critical: state.critical,
        answers: state.answers,
        scores,
        insights: state.insights,
      });
    } finally {
      setIsGeneratingPdf(false);
    }
  }

  function handleSaveInsights(next: SavedInsights) {
    setState((prev) => ({ ...prev, insights: next }));
    setIsDirty(true);
  }

  function handleClearInsights() {
    setState((prev) => ({ ...prev, insights: null }));
    setIsDirty(true);
  }

  return (
    <div className="app-shell">
      <header className="site-header">
        <div className="site-header-inner">
          <div className="brand-lockup">
            <img
              src="/TS_logo_black_yellow.png"
              alt="Tactics Solutions"
              className="brand-logo brand-logo-light"
            />
            <img
              src="/TS_logo_white_yellow.png"
              alt="Tactics Solutions"
              className="brand-logo brand-logo-dark"
            />
            <div>
              <p className="brand-title">{FRAMEWORK.title}</p>
              <p className="brand-subtitle">
                Self-Assessment Scorecard (v{FRAMEWORK.frameworkVersion})
              </p>
            </div>
          </div>

          <div className="header-actions">
            {screen !== "start" && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setScreen("start")}
              >
                Start
              </button>
            )}
            {screen !== "details" && screen !== "start" && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setScreen("details")}
              >
                Details
              </button>
            )}
            {screen !== "assessment" && screen !== "start" && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setScreen("assessment")}
              >
                Assessment
              </button>
            )}
            {screen !== "results" && screen !== "start" && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setScreen("results")}
              >
                Results
              </button>
            )}
            {(hasSavedDraft || hasAnyUserData(state)) && (
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => setClearDialogOpen(true)}
              >
                Clear my data
              </button>
            )}
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="main-content">
        {saveWarning && (
          <div className="alert alert-warn" role="alert">
            <strong>Storage warning:</strong> {saveWarning}
          </div>
        )}
        {versionNotice && screen === "results" && (
          <div className="alert alert-warn" role="status">
            <strong>Version notice:</strong> {versionNotice}
          </div>
        )}

        {screen === "start" && (
          <StartScreen
            hasSavedDraft={hasSavedDraft}
            keepDraft={keepDraft}
            loadError={loadError}
            versionNotice={versionNotice}
            onToggleKeepDraft={handleToggleKeepDraft}
            onNewAssessment={handleNewAssessment}
            onContinueDraft={handleContinueDraft}
            onFileSelected={handleFileSelected}
          />
        )}

        {screen === "details" && (
          <DetailsScreen
            details={state.details}
            critical={state.critical}
            onChangeDetails={handleChangeDetails}
            onToggleCritical={handleToggleCritical}
            onBack={() => setScreen("start")}
            onNext={() => {
              setHighlightedItemId(null);
              setScreen("assessment");
            }}
          />
        )}

        {screen === "assessment" && (
          <AssessmentScreen
            stepIndex={stepIndex}
            answers={state.answers}
            critical={state.critical}
            highlightedItemId={highlightedItemId}
            onSelectStep={(idx) => {
              setHighlightedItemId(null);
              setStepIndex(idx);
            }}
            onChangeScore={handleChangeScore}
            onChangeNotes={handleChangeNotes}
            onBackToDetails={() => setScreen("details")}
            onFinishToResults={() => setScreen("results")}
          />
        )}

        {screen === "results" && (
          <ResultsScreen
            details={state.details}
            answers={state.answers}
            scores={scores}
            insightsSlot={
              <InsightsPanel
                answers={state.answers}
                critical={state.critical}
                scores={scores}
                insights={state.insights}
                onSaveInsights={handleSaveInsights}
                onClearInsights={handleClearInsights}
              />
            }
            onJumpToItem={(dimIndex, itemId) => {
              setStepIndex(dimIndex);
              setHighlightedItemId(itemId);
              setScreen("assessment");
            }}
            onBackToAssessment={() => setScreen("assessment")}
            onSaveJson={handleSaveJson}
            onDownloadPdf={handleDownloadPdf}
            isGeneratingPdf={isGeneratingPdf}
          />
        )}
      </main>

      <footer className="site-footer">
        Tactics Solutions | {FRAMEWORK.title} | Data remains in your browser
        unless you opt in to AI insights.
      </footer>

      <ConfirmDialog
        open={clearDialogOpen}
        title="Clear all assessment data?"
        message="This removes your current answers, notes, details and saved browser draft. Exported JSON or PDF files on your device are not affected."
        confirmLabel="Clear my data"
        danger
        onConfirm={handleClearMyData}
        onCancel={() => setClearDialogOpen(false)}
      />

      <ConfirmDialog
        open={pendingLoad !== null}
        title="Replace unsaved assessment?"
        message="Loading this file will replace your current unsaved answers and notes."
        confirmLabel="Replace and load"
        danger
        onConfirm={() => {
          if (pendingLoad) applyLoadedResult(pendingLoad);
          setPendingLoad(null);
        }}
        onCancel={() => setPendingLoad(null)}
      />

      <ConfirmDialog
        open={newAssessmentConfirmOpen}
        title="Start a new assessment?"
        message="Starting a new assessment will overwrite your saved browser draft or unsaved changes."
        confirmLabel="Start new assessment"
        danger
        onConfirm={startFreshAssessment}
        onCancel={() => setNewAssessmentConfirmOpen(false)}
      />
    </div>
  );
}

export default App;
