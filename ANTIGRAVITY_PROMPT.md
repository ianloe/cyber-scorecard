# Build: Cybersecurity Completeness Assessment web app

## Your role and how to work
You are building a production-quality web app and deploying it to Cloudflare. `framework.json` in the project root is the single source of truth for dimensions, items, wording and the rating scale. Do not rewrite, reorder, add or drop items. Do not hard-code them in components.

Work in this order:
1. Read this brief and `framework.json`. Produce an implementation plan and a task list, then **stop and wait for my approval**.
2. Build the scoring engine first, with unit tests. Do not start the UI until the tests pass.
3. Build the UI, then JSON save and load, then the PDF, then the AI insights.
4. Verify in the browser, including at mobile width, and show me screenshots and a sample PDF.
5. Do not deploy, create Cloudflare resources or ask me to paste a secret into chat. Give me the commands to run.

Check current official documentation for Cloudflare, Wrangler and OpenRouter before relying on memory.

## Stack
- TypeScript, React and Vite, using the Cloudflare Vite plugin.
- **Cloudflare Workers with Static Assets** (not Pages, not Workers Sites).
- One Worker: serves the app and exposes `POST /api/insights`.
- No database, accounts or analytics. Assessment data stays in the browser unless the user asks for AI insights.
- Zod for validation, Vitest for tests, pdfmake for the PDF.
- Keep dependencies few. Self-host fonts; load no third-party scripts except Cloudflare Turnstile.

## Screens
1. **Start:** purpose, privacy note, "New assessment" and "Load saved assessment".
2. **Details:** organisation name, assessor, assessment date (all optional), and a "critical to our business" toggle for each of the 13 dimensions.
3. **Assessment:** one dimension per step, with a progress indicator and free movement between steps. Group items under "Core" and "AI readiness". Each item has a 1 to 5 control showing the scale descriptions, and an "Evidence and notes" text field. Nothing is pre-selected. Fully usable by keyboard.
4. **Results:** summary figures, heatmap of baseline, AI readiness and dimension scores, list of weakest items, AI insights panel, "Save JSON" and "Download PDF".

## Scoring rules (deterministic code only, never the model)
- Item scores are integers 1 to 5.
- Per dimension: `baseline` is the mean of Core items; `aiReadiness` is the mean of AI items.
- A mean is calculated only when every item in that set is scored. Otherwise it is incomplete.
- `dimensionScore = min(baseline, aiReadiness)`. Dimension 13 has no Core items: show baseline as "n/a" and use `aiReadiness`.
- Do not round before calculating. Display two decimals.
- When any dimension is incomplete, average, lowest and profile show "Incomplete". Show which items are missing, with links to them.
- `average` is the sum of the 13 dimension scores divided by 13. Also report the lowest dimension score and the number of dimensions below 3.
- Profile: average below 2 is "High risk"; below 3 is "Basic"; below 4 is "Moderate to strong"; otherwise "Comprehensive".
- Gate: if any dimension marked critical scores below 3, the profile cannot be better than "Basic". "High risk" stays "High risk". State on screen and in the PDF when the gate applied, and which dimensions caused it.
- Use a small tolerance for floating-point comparisons at band boundaries.

Required tests:
- Dimension scores `[3,2,3,3,3,4,2,4,2,3,3,2,2]` give average 36/13 (shown 2.77), lowest 2, five below 3, "Basic".
- Dimension 1 with Core `[3,4,3,2,3,4,3]` and AI `[5,3]` gives baseline 22/7 (3.14), AI readiness 4.00, score 3.14.
- All 5s but one critical dimension at 2 gives "Basic".
- All 1s gives "High risk". One missing item gives "Incomplete".
- Boundaries at exactly 2, 3 and 4.

## Save and load
- "Save JSON" downloads `completeness-<org-or-assessment>-<YYYY-MM-DD>.json`.
- Shape: `{ schemaVersion: 1, frameworkId, frameworkVersion, savedAt, details: { organisation, assessor, assessmentDate }, critical: string[], answers: { [itemId]: { score: 1..5 | null, notes: string } }, insights: null | { generatedAt, model, inputHash, content } }`.
- Store answers only. Recalculate all scores on load; never trust scores from a file.
- Upload by button and drag and drop. Treat the file as untrusted: limit 1 MB, validate with Zod, ignore unknown item IDs, cap text lengths, never render it as HTML.
- On a different `frameworkVersion`, load matching IDs and report what was skipped or is now unanswered. Reject an unknown `schemaVersion` or `frameworkId` with a plain message.
- Confirm before replacing unsaved work. A failed load must leave current answers unchanged.
- Autosave a draft to localStorage (wrapped in try/catch), with a visible "Clear my data" button. Warn before leaving with unsaved changes.

## AI insights
- Model: `nvidia/nemotron-3-ultra-550b-a55b:free` through OpenRouter's chat completions API. Put the ID in a Worker variable `OPENROUTER_MODEL` so it can be changed without code edits.
- `OPENROUTER_API_KEY` is a Worker secret. It must never reach the browser, the repository or logs. Use `.dev.vars` locally and add it to `.gitignore`.

**Privacy (mandatory).** The free endpoint logs usage and its provider asks users not to send confidential or personal data. A security assessment is sensitive. Therefore:
- Send only: dimension IDs, calculated scores, critical flags, profile, and the IDs of items scored 1 or 2.
- Never send organisation name, assessor, dates, notes or any other free text. The Worker must reject payloads with extra fields.
- The Worker, not the browser, builds the prompt and looks up item wording from `framework.json`.
- Insights are opt-in. Before sending, show a plain explanation that scores and weak areas go to a third-party model that logs them, show the exact payload, and require the user to agree.
- Do not log request or response bodies.

**Protecting the key.** Free models allow 20 requests a minute and, on an account that has bought less than USD 10 of credit, 50 a day, shared by all users.
- Require a Cloudflare Turnstile token, verified server-side.
- Add per-IP rate limiting with the Workers rate limiting binding.
- Accept same-origin requests only, limit body size, and never let the client choose the model or prompt.

**Output.** Ask for JSON only, in this shape:
`{ executiveSummary: string, topRisks: [{ dimensionId, title, whyItMatters }], priorityActions: [{ dimensionId, action, horizon: "0-30 days" | "30-90 days" | "90+ days", evidenceOfCompletion }], strengths: string[], boardQuestions: string[] }`

System prompt requirements: British English; no em dashes; no scores or statistics other than those supplied; no claims about the organisation, its sector or incidents; no claim of compliance with any law or standard; no product or vendor names; at most 5 risks, 8 actions and 5 board questions.

Do not assume the model supports structured output parameters. Parse defensively (strip code fences and reasoning text), validate with Zod, check every `dimensionId`, retry once, then fail gracefully. Allow at least 120 seconds, show progress and a cancel button, and handle 429, 5xx, timeout and malformed output with clear messages. Each retry counts against the daily limit.

If insights fail or are declined, the results page and PDF must still work, using a rule-based summary: gated and lowest dimensions first, then items scored 1 or 2. Label which kind of insight is shown. Keep insights in the saved JSON, and mark them out of date when `inputHash` no longer matches the answers.

## PDF report
Generate in the browser with pdfmake, so organisation names and notes never leave the device. A4, real selectable text, consistent margins, page numbers, repeated table headers, no clipped tables or orphaned headings.
1. Cover: logo, title, organisation, assessor, date.
2. Executive summary: average, lowest, number below 3, profile, gate explanation.
3. Heatmap table of all 13 dimensions, with numbers in every cell so colour is not the only signal.
4. Insights: risks, prioritised actions by horizon, strengths, board questions.
5. Weakest items with notes.
6. Appendix: every item with score and notes.
7. Method and limitations: scoring rules; the score is a management aid based on self-assessment, not a measure of breach probability or proof of compliance.

Mark AI-written text as "AI-generated: review before use" and name the model. Allow download of an incomplete assessment only with a clear "INCOMPLETE" mark.

## Design and writing
- Clean, board-ready look. Navy `#002060` table headers with white text, light grey banding, green accent for AI readiness.
- Logo from `public/logo.png`; use a text title if the file is absent.
- Responsive, WCAG 2.2 AA contrast, visible focus states.
- British English in all interface text. No em dashes anywhere. Any currency in SGD or USD only.

## Security
Set a strict Content Security Policy (allow Turnstile only), `X-Content-Type-Options`, `Referrer-Policy` and `frame-ancestors 'none'`. No `dangerouslySetInnerHTML`. Run a dependency audit and report the result.

## Deliverables
Source code; unit tests for scoring, file validation and the insights endpoint (mock OpenRouter); `wrangler.jsonc`; a README covering local development, creating Turnstile keys, `wrangler secret put OPENROUTER_API_KEY`, deployment, and how to restrict access with Cloudflare Access if the app is for invited users only.

## Done means
- All tests and the type check pass.
- Save, clear, then load restores every answer, note and critical flag.
- The browser network log shows no free text or identifying details in any request.
- The API key is absent from the built client bundle.
- The app works end to end with AI insights switched off.
- Report anything you could not verify.
