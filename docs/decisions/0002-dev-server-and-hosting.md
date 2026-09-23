# 0002 — Vite dev server alongside the Hosting emulator

**Stage:** S0 · **Status:** accepted · **Reversible:** yes

## Decision

`npm run dev` runs both:

- the Hosting emulator on `0.0.0.0:5000`, serving `web/dist` and rewriting
  `/api/**` to the `api` function;
- the Vite dev server on `0.0.0.0:5173`, which proxies `/api` to `:5000`.

The operator works at `http://localhost:5173` and gets hot reload. The phone
uses `PUBLIC_BASE_URL` (`:5000`) and never touches Vite. `web/dist` is built
once if it is missing so Hosting always has something to serve.

## Why

`02` §2.1 requires Hosting to be one origin for the UI and the API, and that is
what the phone and the acceptance run exercise. But serving only a production
build would mean rebuilding the web app on every edit for the whole of S2–S7.

The proxy keeps the operator's `/api` path same-origin in both modes, so no code
branches on which server it is talking to.

## Consequence

The UI served at `:5000` is whatever was last built. `npm run build:web`
refreshes it. Acceptance step 1 runs `npm run dev` on a clean checkout, which
builds it.

## Reversing it

Drop the Vite process from `scripts/dev.sh` and build the web app on every
change.
