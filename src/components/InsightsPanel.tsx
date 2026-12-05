import { useEffect, useId, useMemo, useRef, useState } from "react";
import { DIMENSION_BY_ID } from "../lib/framework";
import type { InsightsPrivacyPayload } from "../lib/insightsPayload";
import type { SavedInsights } from "../lib/insightsSchema";
import { collectWeakItems } from "../lib/ruleSummary";
import {
  computeInputHash,
  type AnswersMap,
  type AssessmentScoreResult,
} from "../lib/scoring";

interface InsightsPanelProps {
  answers: AnswersMap;
  critical: string[];
  scores: AssessmentScoreResult;
  insights: SavedInsights | null;
  onSaveInsights: (next: SavedInsights) => void;
  onClearInsights: () => void;
}

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          action?: string;
          callback: (token: string) => void;
          "expired-callback"?: () => void;
          "error-callback"?: () => void;
        }
      ) => string;
      remove: (widgetId: string) => void;
    };
  }
}

function loadTurnstileScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(
      'script[src^="https://challenges.cloudflare.com/turnstile/v0/api.js"]'
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => reject(new Error("Turnstile failed to load")),
        { once: true }
      );
      return;
    }
    const script = document.createElement("script");
    script.src =
      "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Turnstile failed to load"));
    document.head.appendChild(script);
  });
}

export function InsightsPanel({
  answers,
  critical,
  scores,
  insights,
  onSaveInsights,
  onClearInsights,
}: InsightsPanelProps) {
  const [consentOpen, setConsentOpen] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [siteKey, setSiteKey] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string>("");
  const [turnstileError, setTurnstileError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDialogElement>(null);
  const turnstileContainerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const titleId = useId();
  const agreeId = useId();

  const currentHash = useMemo(
    () => computeInputHash(answers, critical),
    [answers, critical]
  );

  const privacyPayload: InsightsPrivacyPayload | null = useMemo(() => {
    if (!scores.isComplete || scores.average === null || scores.lowest === null) {
      return null;
    }
    if (scores.profile === "Incomplete") return null;

    const weakItems = collectWeakItems(answers).map((w) => ({
      itemId: w.itemId,
      score: w.score,
    }));

    return {
      profile: scores.profile,
      average: Number(scores.average.toFixed(6)),
      lowest: Number(scores.lowest.toFixed(6)),
      belowThreeCount: scores.belowThreeCount ?? 0,
      gateTriggered: scores.gateTriggered,
      dimensions: scores.dimensions.map((d) => ({
        dimensionId: d.dimensionId,
        baseline: d.baseline === null ? null : Number(d.baseline.toFixed(6)),
        aiReadiness: Number((d.aiReadiness as number).toFixed(6)),
        dimensionScore: Number((d.dimensionScore as number).toFixed(6)),
        isCritical: d.isCritical,
      })),
      weakItems,
    };
  }, [answers, scores]);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (consentOpen && !el.open) {
      el.showModal();
    } else if (!consentOpen && el.open) {
      el.close();
    }
  }, [consentOpen]);

  useEffect(() => {
    if (!consentOpen || !agreed) {
      setTurnstileToken("");
      return;
    }
    let cancelled = false;

    async function initTurnstile() {
      setTurnstileError(null);
      try {
        let key = siteKey;
        if (key === null) {
          const cfgRes = await fetch("/api/config");
          if (cfgRes.ok) {
            const cfg = (await cfgRes.json()) as { turnstileSiteKey?: string };
            key = cfg.turnstileSiteKey ?? "";
            if (!cancelled) setSiteKey(key);
          } else {
            key = "";
          }
        }
        if (!key) {
          if (!cancelled) {
            setTurnstileError(
              "Turnstile site key is not configured on the server."
            );
          }
          return;
        }

        await loadTurnstileScript();
        if (cancelled || !turnstileContainerRef.current || !window.turnstile) {
          return;
        }
        if (widgetIdRef.current) {
          window.turnstile.remove(widgetIdRef.current);
          widgetIdRef.current = null;
        }
        widgetIdRef.current = window.turnstile.render(
          turnstileContainerRef.current,
          {
            sitekey: key,
            action: "ai-insights",
            callback: (token) => {
              if (!cancelled) setTurnstileToken(token);
            },
            "expired-callback": () => {
              if (!cancelled) setTurnstileToken("");
            },
            "error-callback": () => {
              if (!cancelled) {
                setTurnstileToken("");
                setTurnstileError("Turnstile verification encountered an error.");
              }
            },
          }
        );
      } catch {
        if (!cancelled) {
          setTurnstileError(
            "Could not load Cloudflare Turnstile. Check your connection or content blockers."
          );
        }
      }
    }

    initTurnstile();

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, [consentOpen, agreed, siteKey]);

  useEffect(() => {
    if (!isLoading) {
      setElapsedSec(0);
      return;
    }
    const id = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [isLoading]);

  async function handleRequestInsights() {
    if (!privacyPayload || !turnstileToken || !agreed) return;
    setConsentOpen(false);
    setErrorMsg(null);
    setIsLoading(true);

    const controller = new AbortController();
    abortRef.current = controller;
    const timeoutId = setTimeout(() => controller.abort(), 130_000);

    try {
      const res = await fetch("/api/insights", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          turnstileToken,
          payload: privacyPayload,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        generatedAt?: string;
        model?: string;
        content?: SavedInsights["content"];
      };

      if (!res.ok || !data.content || !data.model || !data.generatedAt) {
        setErrorMsg(
          data.error ||
            `Request failed (HTTP ${res.status}). The rule-based summary above remains available.`
        );
        return;
      }

      onSaveInsights({
        generatedAt: data.generatedAt,
        model: data.model,
        inputHash: currentHash,
        provenance: "api",
        content: data.content,
      });
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        setErrorMsg("AI insights request was cancelled or timed out.");
      } else {
        setErrorMsg("Network error while contacting /api/insights.");
      }
    } finally {
      clearTimeout(timeoutId);
      abortRef.current = null;
      setIsLoading(false);
      setTurnstileToken("");
      setAgreed(false);
    }
  }

  function handleCancelRequest() {
    abortRef.current?.abort();
  }

  const isOutOfDate = Boolean(insights && insights.inputHash !== currentHash);

  return (
    <div className="card">
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "0.75rem",
          flexWrap: "wrap",
        }}
      >
        <div>
          <h2 style={{ marginBottom: "0.2rem" }}>AI insights (optional)</h2>
          <p className="muted" style={{ margin: 0, fontSize: "0.88rem" }}>
            Generates prioritised risks, actions and board questions from
            anonymous scores only.
          </p>
        </div>

        <div className="button-row">
          {insights && !isLoading && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onClearInsights}
            >
              Remove AI insights
            </button>
          )}
          {!isLoading ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={!scores.isComplete}
              onClick={() => {
                setErrorMsg(null);
                setAgreed(false);
                setTurnstileToken("");
                setConsentOpen(true);
              }}
            >
              {insights ? "Regenerate AI insights" : "Generate AI insights"}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-danger"
              onClick={handleCancelRequest}
            >
              Cancel ({elapsedSec}s)
            </button>
          )}
        </div>
      </div>

      {!scores.isComplete && (
        <p className="muted spacer-top" style={{ marginBottom: 0 }}>
          Complete all 13 dimensions before requesting AI insights.
        </p>
      )}

      {isLoading && (
        <div className="alert alert-ai spacer-top" role="status">
          <strong>Generating AI insights...</strong> Elapsed: {elapsedSec}s
          (free-tier models can take up to 120 seconds).
        </div>
      )}

      {errorMsg && (
        <div className="alert alert-danger spacer-top" role="alert">
          <strong>AI insights unavailable:</strong> {errorMsg}
        </div>
      )}

      {insights && (
        <div className="spacer-top">
          <div
            className={`alert ${
              insights.provenance === "api" ? "alert-ai" : "alert-warn"
            }`}
            role="note"
          >
            <strong>
              {insights.provenance === "api"
                ? "AI-generated: review before use"
                : "Imported from file: origin not verified"}
            </strong>{" "}
            | Model: <code>{insights.model}</code> | Generated:{" "}
            {new Date(insights.generatedAt).toLocaleString("en-GB")}
          </div>

          {isOutOfDate && (
            <div className="alert alert-warn" role="status">
              <strong>Out of date:</strong> Your assessment answers or critical
              flags have changed since these AI insights were generated.
            </div>
          )}

          <h3>Executive summary</h3>
          <p>{insights.content.executiveSummary}</p>

          <h3>Top risks</h3>
          {insights.content.topRisks.length === 0 ? (
            <p className="muted">None listed.</p>
          ) : (
            <ul>
              {insights.content.topRisks.map((r, i) => {
                const dim = DIMENSION_BY_ID.get(r.dimensionId);
                return (
                  <li key={`${r.dimensionId}-${i}`} style={{ marginBottom: "0.45rem" }}>
                    <strong>
                      [{dim ? `${dim.number}. ${dim.name}` : r.dimensionId}]{" "}
                      {r.title}:
                    </strong>{" "}
                    {r.whyItMatters}
                  </li>
                );
              })}
            </ul>
          )}

          <h3>Prioritised actions</h3>
          {insights.content.priorityActions.length === 0 ? (
            <p className="muted">None listed.</p>
          ) : (
            <ul>
              {insights.content.priorityActions.map((a, i) => {
                const dim = DIMENSION_BY_ID.get(a.dimensionId);
                return (
                  <li key={`${a.dimensionId}-${i}`} style={{ marginBottom: "0.45rem" }}>
                    <strong>
                      [{a.horizon}]{" "}
                      {dim ? `${dim.number}. ${dim.name}` : a.dimensionId}:
                    </strong>{" "}
                    {a.action}{" "}
                    <span className="muted">
                      (Evidence: {a.evidenceOfCompletion})
                    </span>
                  </li>
                );
              })}
            </ul>
          )}

          <h3>Strengths</h3>
          <ul>
            {insights.content.strengths.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>

          <h3>Board questions</h3>
          <ul>
            {insights.content.boardQuestions.map((q, i) => (
              <li key={i}>{q}</li>
            ))}
          </ul>
        </div>
      )}

      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        onClose={() => {
          const el = dialogRef.current;
          if (el) el.returnValue = "";
          setConsentOpen(false);
        }}
        onCancel={(e) => {
          e.preventDefault();
          setConsentOpen(false);
        }}
      >
        <h1 id={titleId} style={{ fontSize: "1.2rem", marginBottom: "0.5rem" }}>
          Send anonymous scores for AI insights?
        </h1>
        <p style={{ fontSize: "0.92rem" }}>
          Your organisation name, assessor, dates, and evidence notes are{" "}
          <strong>never</strong> sent. Only the dimension IDs, calculated
          scores, critical flags, profile, and weak item IDs shown below will be
          sent to a third-party model via OpenRouter, which logs free-endpoint
          usage.
        </p>

        <pre className="payload-preview">
          {privacyPayload ? JSON.stringify(privacyPayload, null, 2) : ""}
        </pre>

        <div style={{ marginTop: "0.85rem" }}>
          <label
            htmlFor={agreeId}
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: "0.5rem",
              fontSize: "0.9rem",
              cursor: "pointer",
            }}
          >
            <input
              id={agreeId}
              type="checkbox"
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
              style={{ marginTop: "0.2rem" }}
            />
            <span>
              I understand that these scores and weak item IDs will be sent to
              a third-party model that logs requests, and I wish to proceed.
            </span>
          </label>
        </div>

        <div
          ref={turnstileContainerRef}
          style={{ marginTop: "0.85rem", minHeight: "65px" }}
        />
        {turnstileError && (
          <div className="alert alert-danger" role="alert">
            {turnstileError}
          </div>
        )}

        <div className="dialog-actions">
          <button
            type="button"
            className="btn btn-secondary"
            autoFocus
            onClick={() => setConsentOpen(false)}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!agreed || !turnstileToken}
            onClick={handleRequestInsights}
          >
            Send and generate insights
          </button>
        </div>
      </dialog>
    </div>
  );
}
