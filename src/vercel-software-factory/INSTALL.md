# Install Vercel Software Factory

You are a coding agent installing this standalone software factory on the user's machine.

> **Standalone project only:** Install this into its own new directory (for example, `~/vercel-software-factory` or a fresh folder beside the user's other repos) — **never** inside an existing application repository. Once running, this single installation can run jobs against any clean local Git repository on the machine. If the user pasted an install prompt while inside an existing project repo, ask for or confirm a separate directory before writing files.

The source lives at `https://github.com/zazencodes/zazencodes-season-3/tree/main/src/vercel-software-factory`. Raw files can be fetched from:

```text
https://raw.githubusercontent.com/zazencodes/zazencodes-season-3/main/src/vercel-software-factory/<path>
```

## 0. Check prerequisites

Stop and report if any of these are missing:

- **Node.js 24+** (`node -v`) and **npm**
- **Git** (`git --version`)
- **Vercel CLI** (`vercel --version`) — needed for the default OIDC auth flow unless the user prefers manual API keys in `.env`
- A trusted, single-user local machine (the dashboard server binds to loopback only and has no multi-user auth; never proxy it externally)

## 1. Copy the factory into a new directory

Create the target directory (e.g. `mkdir -p ~/vercel-software-factory && cd ~/vercel-software-factory`) and fetch these files unchanged:

```text
.env.example
.gitignore
DESIGN.md
PRODUCT.md
package.json
package-lock.json
shared.ts
tsconfig.json
server/app.ts
server/app.test.ts
server/auth.ts
server/auth.test.ts
server/catalog.ts
server/catalog.test.ts
server/gateway.mts
server/gateway.test.ts
server/helper.test.ts
server/index.ts
server/pipeline.ts
server/repo.ts
server/repo.test.ts
server/sandbox.ts
server/sandbox.test.ts
server/store.ts
skill/software-factory/SKILL.md
skill/software-factory/factory.mjs
web/FactoryMap.tsx
web/JobView.tsx
web/ModelPicker.tsx
web/Pipeline.tsx
web/Timeline.tsx
web/api.ts
web/diagrams.css
web/index.html
web/main.tsx
web/styles.css
```

You can download them with `curl` from the raw GitHub URL above (creating parent folders with `mkdir -p "$(dirname "$f")"`), or use `git clone --filter=blob:none --sparse` on `https://github.com/zazencodes/zazencodes-season-3.git` and copy `src/vercel-software-factory/` into the new directory (excluding `docs/` if you want a minimal checkout).

## 2. Install dependencies and build

From the new factory directory:

```sh
npm ci
npm run build
```

## 3. Connect Vercel credentials

The factory needs access to **Vercel AI Gateway** and **Vercel Sandbox**. No app deployment is required.

### Default path (Vercel CLI OIDC — recommended)

```sh
vercel login  # skip if `vercel whoami` already succeeds
vercel link   # select the Vercel project to bill; only needed once
```

Both services use short-lived project OIDC tokens refreshed automatically by the Vercel SDK through the CLI login. No manual API keys are required.

### Manual override (`.env`)

If the user prefers explicit keys instead of CLI login, copy `.env.example` to `.env` (never commit `.env`) and set:

- `AI_GATEWAY_API_KEY` — from [Vercel AI Gateway authentication](https://vercel.com/docs/ai-gateway/authentication-and-byok/authentication)
- For [Vercel Sandbox authentication](https://vercel.com/docs/vercel-sandbox/concepts/authentication): either `VERCEL_OIDC_TOKEN` (short-lived) or all three of `VERCEL_TOKEN`, `VERCEL_TEAM_ID` (`VERCEL_ORG_ID` also works), and `VERCEL_PROJECT_ID`

Restart the server and refresh the dashboard after changing credentials. Note that the dashboard's setup indicators detect whether credentials are present, not account permissions, model availability, or billing credits.

## 4. Link the `software-factory` agent skill

Link `skill/software-factory/` into the user's shared agent skills directory so coding agents in *any* project can submit and monitor jobs:

```sh
mkdir -p "$HOME/.agents/skills"
ln -sfn "$PWD/skill/software-factory" "$HOME/.agents/skills/software-factory"
```

If the user's agent runtime reads skills from another path (such as `~/.claude/skills/`), symlink it there as well and remind them to restart any agent that caches skill discovery.

The portable Node helper requires no specific agent runtime:

```sh
sf="$HOME/.agents/skills/software-factory/factory.mjs"
node "$sf" settings
node "$sf" submit /absolute/path/to/repo 'Add CSV export and a regression test.'
node "$sf" list
node "$sf" status JOB_ID
node "$sf" inspect JOB_ID
```

- `submit` accepts an optional JSON argument shaped like the `models` object from `settings` to override models for that single job.
- Append `--preview` only when the user explicitly asks for a public sandbox preview URL.
- Approval and discard intentionally stay in the dashboard — agents must never call approval endpoints themselves.
- If a submission times out, check `list` before resubmitting.

## 5. Verify

Run the offline checks from the factory directory (tests use temporary Git repos and simulated Sandbox/FX responses; no cloud credentials needed):

```sh
npm run check
npm test
npm run build
```

All three commands must exit `0`.

## 6. Start and hand over

Start the server from the factory directory:

```sh
npm start
```

Open the local URL printed by the server in the user's browser, then report:

- Where the factory was installed
- Whether Vercel AI Gateway and Sandbox credentials are ready (or which step the user still needs to complete interactively, such as `vercel login` / `vercel link`)
- Where the `software-factory` skill was linked
- How to test it: submit a small change on a clean local Git repository, inspect the reports and diff in the dashboard, and accept it onto a local `factory/job-*` branch

## Architecture and operational limits

- **Snapshots:** Each job creates a root-relative `git archive` of committed `HEAD` (no git history, no uncommitted edits, common secret filenames excluded in `server/repo.ts`). This is **not** a secret content scanner. No symlinks or submodules. Limits: 128 MiB archive, 5 MiB UTF-8 Git patch. Binary patches are supported; review generated binaries carefully.
- **Pipeline:** `Clone → Spec → Setup → Build → Checks → parallel reviews (Code, Security, Edge-case) → optional Preview`. Setup runs `npm ci` for supported lockfiles; Checks runs the project's test script. `server/pipeline.ts` passes a versioned JSON handoff (request, base commit, prior reports, test evidence, patch SHA-256) so all three reviewers inspect the exact same Build candidate.
- **Gateway failovers:** Each stage runs FX once with a primary model and 1–11 distinct fallbacks. A sandbox-local adapter sets `providerOptions.gateway.models` so AI Gateway handles failover per request.
- **Sandboxes & concurrency:** Up to 3 concurrent jobs, 30-minute sandbox lifetime. Restarting the server marks interrupted jobs failed rather than automatically replaying potentially billable work.
- **Security & egress:** Each disposable VM installs a checksum-pinned FX `0.0.21` and runs `fx ask` inside the VM only. The [Vercel Sandbox firewall](https://vercel.com/docs/sandbox/concepts/firewall) injects the Gateway credential outside the VM and restricts egress to FX releases, the npm registry, and Vercel AI Gateway.
- **Public previews:** Off by default. When opted in, expects a Vite-compatible `npm run dev` on port `5173`, exposed at a public URL for up to 15 minutes (or until approved/discarded).
- **Local storage:** Job history, events, and reports are stored unencrypted in `~/.software-factory/factory.sqlite`.
