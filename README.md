<p align="center">
  <img src="public/icons/icon-192.png" alt="Cybersecurity Completeness Assessment" width="128" />
</p>

# Cybersecurity Completeness Assessment

A production web application for the **Completeness in Cybersecurity Defence: AI Revision** self-assessment (`framework.json`). Built with TypeScript, React, Vite, `pdfmake`, and **Cloudflare Workers with Static Assets**.

All assessment data, organisation details, notes, and PDF generation stay in the browser unless the user explicitly opts in to sending anonymous scores to the AI insights endpoint (`POST /api/insights`).

## Local development

1. Install dependencies:

```sh
npm install
```

2. Create `.dev.vars` from the example file (never commit `.dev.vars`):

```sh
cp .dev.vars.example .dev.vars
```

Replace `OPENROUTER_API_KEY` in `.dev.vars` with your OpenRouter key if you want to test live AI insights locally. `.dev.vars.example` includes Cloudflare's always-pass local Turnstile test keys (`TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`), overriding the production site key in `wrangler.jsonc` during local development.

3. Start the local dev server (runs both Vite and the Cloudflare Worker):

```sh
npm run dev
```

4. Run unit tests and type-checking:

```sh
npm test
npm run typecheck
```

## Creating Cloudflare Turnstile keys

1. In the Cloudflare dashboard, go to **Turnstile** and select **Add widget**.
2. Enter your production hostname(s) and choose **Managed** (or **Invisible**).
3. Copy the **Site Key** into `vars.TURNSTILE_SITE_KEY` in `wrangler.jsonc`.
4. Store the **Secret Key** as a Worker secret (never in `wrangler.jsonc` or git):

```sh
npx wrangler secret put TURNSTILE_SECRET_KEY
```

## Setting the OpenRouter API key

Store your OpenRouter API key as a Worker secret:

```sh
npx wrangler secret put OPENROUTER_API_KEY
```

To change the model without editing code, update `vars.OPENROUTER_MODEL` in `wrangler.jsonc` (default: `nvidia/nemotron-3-ultra-550b-a55b:free`).

## Deployment

Build and deploy the single Worker (serving static assets and `/api/insights`):

```sh
npm run build
npx wrangler deploy
```

## Restricting access and verifying hostnames

`wrangler.jsonc` sets `"workers_dev": false` and `"preview_urls": false`, and binds the Worker to the custom domain `cyber-scorecard.ianloehome.net`.

After deploying, verify every hostname while signed out:

```sh
curl -I https://cyber-scorecard.ianloehome.net/
curl -I https://cyber-scorecard.<your-subdomain>.workers.dev/
```

The `workers.dev` and preview hostnames must not serve the app. If you later enable Cloudflare Access for invite-only use, also verify that signed-out requests to `https://cyber-scorecard.ianloehome.net/` and `https://cyber-scorecard.ianloehome.net/api/config` are redirected or refused with HTTP 401/403, and add server-side `Cf-Access-Jwt-Assertion` validation in `worker/index.ts`.
