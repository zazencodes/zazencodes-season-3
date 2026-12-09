# Factory workflow

This folder is the factory's workflow for this repo. `software-factory serve` reads it on every job, so edits apply to the next session that starts. The factory code itself lives elsewhere and carries nothing specific to this app.

```text
request ─► spec writer ─► [spec approval] ─► worktree + Neon branch ─► builder ─► migrate + checks
                                                                          ▲              │
                                                                          │              ▼
                                                     rework (rounds left) └── code-quality · security · edge-cases
                                                                                         │ (in parallel)
                                                                                         ▼
                                                                  preview ─► operator: approve or discard
```

## Stages

| Stage | What happens | Pi role (`roles/`) |
|---|---|---|
| Spec | Turns the request into a spec. Runs read-only in the main checkout. | `spec-writer.md` |
| Spec approval | Only when `workflow.specApproval` is `true`: the job waits for the operator. | |
| Setup | `git worktree add -b factory/<job>` from `mainBranch`, a Neon branch `factory/<job>` from `neon.parentBranch`, the worktree `.env` from `workspace.env`, then `workspace.setup`. | |
| Build | The builder implements the spec in the worktree. The factory commits. | `builder.md`, then `builder-rework.md` |
| Checks | `migrations.command`, then every `checks` command, in the worktree with the job's database. A failure sends the output back to the builder while rounds remain. | |
| Review | One Pi session per name in `workflow.reviewers`, in parallel, read-only. Each starts its reply with `VERDICT: PASS` or `VERDICT: CHANGES`. | `reviewer-<name>.md` |
| Rework | Any CHANGES while rounds remain (`workflow.maxBuildRounds` counts every build): the builder continues its own session with the findings, then checks and review run again. | `builder-rework.md` |
| Preview | `preview.command` in the worktree on port `preview.basePort + job number`, with the job's database. | |
| Video (optional) | Only with `video.enabled`, on request (**Record video**, or `software-factory video <job>`) or with `video.recordEveryJob`. The factory opens the preview in agent-browser and records it while a Pi session shows the feature, then ffmpeg cuts every pause to at most a second and holds the last frame for two. Each take is kept; the newest supersedes the others. A failed take leaves the job ready. Approve and **Update from main** wait while a take records; discard stops it. Setup: `docs/videos.md` in the factory. | `video.md` |
| Decision | Always the operator. Approve merges `factory/<job>` into `mainBranch` and runs `migrations.command` on the main database; if either fails, the merge is undone and the job stays open. Discard removes the preview, worktree, Git branch and Neon branch. | |

Approvals run one at a time. When main has moved and the merge conflicts, choose **Update from main**: the factory merges main into the job, the builder resolves the conflicts, and checks and review run again.

## Rules every job follows

- Every job gets its own worktree and its own Neon branch, UI-only work included. The builder, the checks and the preview all use that branch.
- Data and schema changes travel with the code as one new migration, `migrations/<job>.sql`. Existing migrations never change. The factory refuses any other migration change.
- The factory checks every build: `.env` must stay untracked and no credential may appear in the change. Anything the builder leaves listening on the job's port is stopped before the preview starts.
- Pi sessions run as noninteractive subprocesses (`pi --mode json`). The dashboard shows each one: prompt, replies, tool calls and results. Connection strings, passwords and API keys are masked before anything is stored or shown. Pi's own session files stay in `.factory/jobs/<job>/pi/`.

## factory.json

| Field | Meaning |
|---|---|
| `app.name` | Shown on the dashboard and given to the roles as `{{appName}}`. |
| `mainBranch` | The branch jobs start from and merge into. Approvals need the main checkout on it and clean. |
| `worktreeDir` | Where job worktrees go, relative to the repo root. Keep it outside the repo. |
| `issuesDir` | Issue files the dashboard offers to submit. |
| `dashboard.port` | The dashboard: `http://localhost:<port>`. |
| `pi.command` | How to start Pi. It runs with the factory's environment and uses your own Pi setup: its logins, keys and settings. |
| `pi.args` | Extra Pi flags for every session. The defaults keep personal extensions, skills and prompt templates out of factory sessions. |
| `pi.timeoutMinutes` | A session running longer is stopped and the job fails. |
| `neon.command` | How to run the Neon CLI. It must be signed in (`neon auth`) or have `NEON_API_KEY` set. |
| `neon.projectIdEnv` | The `.env` key with the Neon project id. |
| `neon.parentBranch` | The Neon branch each job branches from: the main database. |
| `neon.expiresInDays` | Neon deletes a job's branch after this many days if the job never finishes (at most 30). |
| `neon.connectionStringArgs` | Flags for `neon connection-string`. `--ssl verify-full` keeps the `pg` driver quiet and verifies the server. |
| `workspace.env` | Written to the worktree `.env` and passed to every worktree command. Placeholders: `{{databaseUrl}}`, `{{port}}`, `{{jobId}}`. These keys are removed from the factory's own environment before it runs anything. |
| `workspace.setup` | Commands that prepare a fresh worktree. |
| `migrations.dir`, `migrations.command` | Where migrations live and the command that applies pending ones (to the job database in the worktree, to the main database on approval). |
| `checks` | Commands that must pass before review. |
| `preview` | How the app starts, its port base, health path and start timeout. |
| `workflow.specApproval` | `true` pauses every job after its spec. |
| `workflow.reviewers` | Reviewer names; each needs `roles/reviewer-<name>.md`. |
| `workflow.maxBuildRounds` | Builds per job, the first included. |
| `workflow.maxConcurrentJobs` | Jobs working at once; more wait in the queue. |
| `workflow.commandTimeoutMinutes` | Setup, migration, check and Neon commands running longer are stopped and fail the job or the approval. |
| `video.enabled` | `false` until videos are set up (the factory's `docs/videos.md`). While it is off, **Record video** offers the setup prompt instead of recording. |
| `video.command` | How to run agent-browser, which records videos. Only videos need it, with ffmpeg on `PATH`. |
| `video.recordEveryJob` | `true` records a video as soon as each job's preview is ready. Needs `video.enabled`. |
| `video.viewport` | The browser's `width` and `height` in pixels: the size of the video. |
| `tools` | Pi tools per role. Reviewers and the spec writer get read-only tools. The video role gets `bash` to run agent-browser and `read`. |

## models.json

The Pi model and thinking level of every worker. Set them in the **Models** section of the dashboard: it lists every model Pi can run, and saving commits this file to the main branch, so approvals keep a clean checkout. You can also edit it by hand and commit it; the factory reads it when `serve` starts.

| Field | Meaning |
|---|---|
| `default.model` | The system default Pi model, `provider/id`. See `pi --list-models`. |
| `default.thinking` | The system default thinking level: `off`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max`. Pi clamps it to what a model supports. |
| `workers.<worker>.model` | `"default"` or a Pi model for that worker alone. |
| `workers.<worker>.thinking` | `"default"` or a thinking level for that worker alone. |

The workers are `spec-writer`, `builder`, `reviewer-<name>` for each entry in `workflow.reviewers`, and `video`. Every one must be listed. A session uses the models saved when it starts.

## .env

Keys for the factory's Pi sessions, such as `OPENAI_API_KEY=...`, one `NAME=value` per line. Every Pi session and the dashboard's model list get them on top of the environment `serve` starts with; a value here wins over the same name there. The app's own setup, migration, check and preview commands never get them. Git ignores this file, the factory masks every value in it, and it may not set a name `workspace.env` sets. `init` creates it; the factory refuses to start without it.

## Role prompt placeholders

`{{appName}}`, `{{jobId}}`, `{{title}}`, `{{request}}`, `{{spec}}`, `{{mainBranch}}`, `{{branch}}`, `{{worktree}}`, `{{port}}`, `{{previewUrl}}`, `{{migrationsDir}}`, `{{migrationFile}}`, `{{migrateCommand}}`, `{{checkCommands}}`. Builders also get `{{round}}` and `{{feedback}}`; reviewers get `{{round}}`, `{{reviewer}}`, `{{diff}}`, `{{buildSummary}}` and `{{checks}}`; the video role gets `{{browserCommand}}`. An unknown placeholder stops the job with an error.
