# oss-newsletter

A self-hosted newsletter platform on Cloudflare Workers, sending through Brevo. `README.md` shows the app and `docs/setup.md` explains how to set it up. `docs/specs/2026-12-14-initial-build.md` is the spec the first build ran from; read it before changing behaviour.

## Layout

- `src/server/hosted.ts`: the hosted worker (`wrangler.jsonc`), deployed to `PUBLIC_BASE_URL`. Public pages, confirmation links, `/images/:key`, and the cron scheduler.
- `src/server/admin.ts`: the admin worker (`wrangler.admin.jsonc`). Runs only on the owner's computer and is never deployed. It serves the app from `dist/app` and the admin API under `/api`.
- `src/app`: the admin app (React, Vite, Tailwind v4, shadcn/ui New York). Add components with `pnpm dlx shadcn@latest add <name>`.
- `src/shared`: constants, domain types and the admin API contract (`api.ts`), shared by server and app. `src/shared/constants.ts` holds the newsletter's identity: name, tagline, sender, footer address and image host.
- `migrations`: D1 schema. Add a new numbered file; never edit an applied one.

## Environments

- One hosted worker, `relink-mail`, deployed in one of two modes.
- Test (`pnpm deploy:test`): D1 `relink-mail-test`, transactional email through Brevo's sandbox, newsletters to the `<name> Test` Brevo list.
- Live (`pnpm deploy:live`): D1 `relink-mail-live`, real delivery, newsletters to the `<name> Live` Brevo list. Running it is the production switch; it is the owner's call.
- The admin worker runs locally (`pnpm admin:test` or `pnpm admin:live`) with remote bindings to that environment's database.
- Both use the R2 bucket `relink-mail-images`. Image URLs always use `IMAGE_BASE_URL`.
- Secrets: `BREVO_API_KEY` in `.dev.vars` locally (see `.dev.vars.example`). The hosted worker holds `BREVO_API_KEY` and `TURNSTILE_SECRET_KEY`; both modes share them.

## Rules

- Every transactional Brevo call goes through `sendTransactionalEmail` in `src/server/brevo/client.ts`. Every other Brevo call goes through `brevoApi`.
- Code that calls Brevo takes `BrevoDeps` so tests can pass a fixture fetch (`test/brevo-fixtures.ts`). Tests make no network calls; the real `fetch` throws in tests.
- Never send to the Live list or to an address the owner doesn't control while developing.
- Settings are read with `loadConfig`, which throws on anything missing. No silent defaults.

## Commands

- `pnpm test`, `pnpm typecheck`, `pnpm build:app`
- `pnpm admin:test` / `pnpm admin:live`: the admin app at http://localhost:8787
- `pnpm deploy:test` / `pnpm deploy:live`: apply migrations, then deploy the hosted worker in that mode
