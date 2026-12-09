# Software Factory

A local software factory for an existing Git project. Submit several feature requests at once. For each one, a Pi session writes a spec. The factory then gives the job its own Git worktree and its own Neon database branch. A Pi builder implements the spec, and three Pi reviewers check the result in parallel. The app runs as a preview on the job's own port with the job's own data. You inspect it and approve or discard.

```text
request ─► spec writer ─► [spec approval] ─► worktree + Neon branch ─► builder ─► migrate + checks
                                                                          ▲              │
                                                     rework (rounds left) └── code quality · security · edge cases
                                                                                         │  in parallel
                                                                  preview ─► you: approve (merge + migrate main) or discard
```

Everything runs locally: the runner, the dashboard, the Pi sessions and the previews. Neon supplies the database branches.

## How it works

- **One job, one workspace.** Every job gets a worktree on `factory/<job>` and a Neon branch `factory/<job>` copied from main. UI-only jobs get one too. The builder, the checks and the preview all use that branch's connection string.
- **Pi as a subprocess.** Each role is a noninteractive Pi run (`pi --mode json`). The factory reads Pi's JSONL event stream and turns each run into a transcript: the prompt, replies, thinking, tool calls and their results. The builder continues its own Pi session through every rework round.
- **The workflow lives in your repo.** `software-factory init` writes `factory/` into the target repo: `workflow.md`, one prompt per role in `roles/`, `factory.json` with every setting, and `models.json` with each worker's Pi model. Edit them like any other file; the next session uses your version.
- **Data travels as migrations.** A job may add exactly one migration, `migrations/<job>.sql`. The factory applies migrations to the job's branch before the checks run. On approval it merges the code and runs the same migration on the main database. If either step fails, it undoes the merge. It never copies branch data back to main.
- **You always decide.** Every job stops at a running preview. Approvals run one at a time. If main has moved on and the merge conflicts, the approval is undone and the error shows on the job. **Update from main** then has the builder resolve the conflicts, and the checks and reviews run again.
- **Credentials stay out of what you see.** Connection strings, their passwords, API keys from the environment and every value in `factory/.env` are masked before anything is stored or served, including live streaming text and command logs. Pi's own session files stay in `.factory/jobs/<job>/pi/` and are never served. A build that tracks `.env` or puts a known credential into the change fails before review.
- **A model per worker.** The board's **Models** section sets the system default Pi model and thinking level, and optionally a model and thinking level for each worker: the spec writer, the builder, each reviewer and the video recorder. The picker lists every model Pi can run, searchable, and takes any other `provider/id` too. Saving commits `factory/models.json` to main. A new install runs every worker on `openai/gpt-6.2-sol` at `medium`. Prompts and stages do not depend on the model.

## Trust and isolation

The builder is a Pi session with `bash`, running as your user, without a sandbox. It can read anything you can, including the main checkout's `.env`, and it can reach the dashboard API on localhost. The factory limits what it controls:

- reviewers and the spec writer get read-only tools;
- each job works in its own worktree and database branch;
- the main checkout and main database change only on your approval;
- builds that commit credentials are refused;
- anything left listening on a job's port is stopped before its preview starts.

Other background processes a builder starts can outlive the job. Run the factory on repos and models you trust, on a machine where that access is acceptable.

Discard deletes only what the job itself created. If a Neon branch name was already taken, the job fails without touching that branch. `clean` never deletes Neon branches by name.

## Requirements

- Node 24 or later. It runs the TypeScript directly; there is no build step.
- [Pi](https://github.com/earendil-works/pi), set up with a provider: `pi --list-models` should list the model you want.
- The Neon CLI, signed in (`npx neon@latest auth`), or `NEON_API_KEY` set. Your project's main database must be on Neon.
- Git.

## Install

Ask your coding agent to install the factory, from inside the project you want it to work on:

```text
Install the software factory in this project. It's in the GitHub repo zazencodes/zazencodes-season-3, in the folder src/neon-software-factory.
```

### Steps for the agent

Run these in order from the project root. If a step fails, stop and tell the user what failed.

1. Check the requirements above: `node --version` is 24 or later, `pi --list-models` lists models, and the Neon CLI is signed in (`npx neon@latest me`) or `NEON_API_KEY` is set.
2. Clone the repo outside the project and put `software-factory` on the PATH:

   ```bash
   git clone https://github.com/zazencodes/zazencodes-season-3.git ~/zazencodes-season-3
   cd ~/zazencodes-season-3/src/neon-software-factory
   npm install
   npm link
   ```

3. Ask the user what to call the app. Then, in the project:

   ```bash
   software-factory init --name "<app name>"
   ```

   `init` writes `factory/`, installs the factory-mode skill in `.claude/skills/` and `.agents/skills/`, writes `factory/.env` (see [Pi's keys](#pis-keys-factoryenv)) and adds `.factory/` and `.env` to `.gitignore`. `factory/models.json` runs every worker on `openai/gpt-6.2-sol`.
4. Fit `factory/factory.json` to the project. Read its README, scripts and `AGENTS.md`, then set `workspace.setup`, `migrations`, `checks` and `preview` to the project's real install, migrate, check and start commands. `factory/workflow.md` documents every field.
5. Make sure the project's `AGENTS.md` tells the factory's roles how the app is laid out, run, migrated and checked. Write it if it is missing.
6. Commit the install:

   ```bash
   git add .gitignore factory .claude/skills/factory-mode .agents/skills/factory-mode AGENTS.md
   git commit -m "Install the software factory"
   ```

7. Read `.agents/skills/factory-mode/SKILL.md`, so you can follow factory mode in this session even before your agent loads new skills.
8. Tell the user the factory is installed. The next steps are theirs: connect the Neon database, put any key Pi needs in `factory/.env`, then turn on factory mode. Don't start the factory yourself.

## Connect your Neon database

The factory branches the project's Neon database for every job. Ask your agent:

```text
Connect the factory to this project's Neon database.
```

Steps for the agent: the project's data must already be on a Neon project's main branch. If it isn't, stop and tell the user. Otherwise:

1. Find the project id with `npx neon@latest projects list`, and set `NEON_PROJECT_ID=<id>` in `.env`.
2. Remove any `DATABASE_URL` line already in `.env`, then write the main branch's connection string straight into `.env`, so it is never printed:

   ```bash
   printf 'DATABASE_URL="%s"\n' "$(npx neon@latest connection-string main --ssl verify-full --project-id <id>)" >> .env
   ```

## Pi's keys: factory/.env

Pi runs with your own setup: the logins, keys and settings you already use with `pi`. When Pi needs a key it doesn't already have, put it in `factory/.env`, one `NAME=value` per line:

```text
OPENAI_API_KEY=sk-...
```

- Only the factory's Pi sessions get these values, on top of the environment the factory starts with. A value here wins over the same name there. Your app's own commands (setup, migrations, checks and previews) never see them.
- The dashboard's model list comes from Pi with the same keys, so models that need a key appear once it's here.
- Git ignores the file, and the factory masks every value in it wherever it stores or shows output. Your agent never needs to see the key: add it yourself.
- The factory reads the file when it starts. After changing it, restart the factory: turn factory mode off and on again, or run `software-factory stop` and `software-factory start`.
- The factory refuses to start if the file is missing, if Git doesn't ignore it, or if it sets a name the factory sets for each job, such as `DATABASE_URL`.

## Factory mode

The `factory-mode` skill works with Claude Code and with Codex and other agents. Put any key Pi needs in `factory/.env` first, then ask your agent:

```text
Start the software factory and open its dashboard.
```

The agent runs `software-factory start`, which starts the factory in the background, and opens the dashboard. From then on, every feature you ask for becomes a job: the agent submits it, follows it with `software-factory wait`, and reports the worktree, branches, preview and reviews from `software-factory status`. It approves, discards or updates a job only when you say so. Say "factory mode off" and the agent runs `software-factory stop`, which refuses while jobs are still working unless you confirm.

## Use it

Open the dashboard and choose **New jobs**. Tick issue files from `issues/`, or type a request, then start them together. Or use the CLI while the factory runs:

```bash
software-factory submit issues/*.md               # one job per file
software-factory submit --text "Add CSV export"   # a short request
software-factory list
software-factory status 003-csv-export            # branches, preview, verdicts, error
software-factory wait 003-csv-export              # follow it until it needs you or is done
software-factory approve 003-csv-export           # merge into main, migrate main, clean up
software-factory discard 004-dark-mode            # stop the preview, delete worktree and branches
software-factory update 002-plan-tabs             # merge main into the job; the builder resolves conflicts
software-factory retry 002-plan-tabs              # resume a failed job from its spec, review or preview stage
software-factory video 003-csv-export             # record a video of the preview (optional, see below)
software-factory stop                             # stop the factory started with `start`
software-factory clean                            # with the factory stopped: discard every job, remove leftover worktrees and factory/* Git branches
```

The board shows every job: its stage, reviewer verdicts, Git and Neon branches, and a preview link with a live indicator. The factory floor, pinned to the bottom of every page, has a column per stage and shows each job in the stage it is in now. Open a job to see its spec, each build round with its check output and review reports, and an activity log. **Conversations** shows each Pi session read-only, live while it runs. Stopping the factory (`software-factory stop`, or Ctrl-C on `serve`) stops its Pi sessions and previews. On the next start, jobs that were mid-pipeline are marked failed, and the previews of jobs waiting for a decision come back.

## Videos (optional)

A job can come with a short video of its preview showing the feature. Choose **Record video** on a job waiting for your decision, or set `video.recordEveryJob` in `factory.json` to record every job once its preview is ready. A Pi session with the video worker's model drives the preview in a headless browser while [agent-browser](https://github.com/vercel-labs/agent-browser) records it. Then ffmpeg cuts every pause to at most a second. Each job's **Video** tab shows the steps live, plays the video and keeps every take, with the newest one superseding the others.

Videos ship with every install but stay off until they are set up: `video.enabled` in `factory.json` is `false`. They need agent-browser and ffmpeg, which the rest of the factory never uses. While videos are off, **Record video** shows a prompt to paste into your coding agent; the agent installs both, checks them and turns `video.enabled` on. The prompt points the agent at [docs/videos.md](docs/videos.md), the setup guide, which also explains how a take works and where the videos go.

## Tests

```bash
npm test
```

The unit tests cover redaction, prompt rendering, verdict parsing, config validation and Pi stream parsing. The end-to-end tests run the real factory with the fixtures in temporary Git repos. They cover:

- concurrent jobs and a rework round;
- the migration contract;
- concurrent approvals, and a conflicting approval resolved through **Update from main**;
- a failed model call, cancelling a running job, and `clean`;
- no credentials anywhere in stored output;
- the dashboard API's origin and Host checks;
- videos: the setup prompt while they are off, recording, takes, byte-range serving, failed and cancelled takes, and `video.recordEveryJob`.

## Layout

```text
bin/software-factory.ts  the CLI entry
src/factory.ts           the job pipeline, approvals and cleanup
src/pi.ts                one Pi session: argv, JSONL stream, transcript, outcome
src/neon.ts              Neon CLI calls
src/git.ts, preview.ts   worktrees and branches; app previews on their own ports
src/server.ts            dashboard server: JSON API and server-sent events (127.0.0.1 only)
src/jobs.ts              job records and transcripts under .factory/jobs/
src/redact.ts            credential masking
src/video.ts             videos: agent-browser steps, ffmpeg trimming and the setup prompt
src/init.ts, config.ts   software-factory init and factory.json validation
src/models.ts            models.json: each worker's Pi model, and Pi's model list
template/factory/        workflow.md and role prompts copied into a target repo
template/skills/         the factory-mode skill, installed for Claude Code and other agents
dashboard/               the dashboard: HTML, CSS and JS, no build step
docs/videos.md           the video setup guide
fixtures/                fake Pi, Neon, agent-browser and ffmpeg (tests only)
test/                    node:test suites
```
