# AGENTS.md

The software factory: a local runner and dashboard that turns feature requests into reviewed, previewed candidates in a target Git repo. Each job pairs a worktree with a Neon branch. Read `README.md` for the design and `template/factory/workflow.md` for the stages.

## Rules

- Node 24 runs the TypeScript directly. No build step, no runtime dependencies beyond the two `@fontsource` font packages. Use only erasable TypeScript syntax, and import local files with `.ts`.
- The factory is generic. Nothing about a specific app belongs in `src/`, `dashboard/` or `template/`. App knowledge lives in the target repo's `factory/` and `AGENTS.md`.
- Fail loudly. No silent fallbacks or hidden defaults: every setting is written out in `factory.json`, and every worker's Pi model in `models.json`.
- Credentials never reach transcripts, logs, job records, errors or the dashboard. Route anything shown or stored through the job's redactor.
- Pi's JSONL stream is split on LF only (see Pi's `docs/json.md`); never use `readline` for it.
- Videos are optional: nothing outside `src/video.ts`, a job's video takes and the Video tab may need agent-browser or ffmpeg. Their commands and flags follow `agent-browser --help`; note in `src/video.ts` the version they were checked against.
- Neon commands and flags follow `neon <cmd> --help` and https://neon.com/docs/reference/neon-cli. Note in `src/neon.ts` the CLI version they were checked against.

## Verify

- `npm test`: unit and end-to-end tests with fixtures, in temporary Git repos. They use only the fakes in `fixtures/`: `fake-pi.ts`, `fake-neon.ts`, `fake-agent-browser.ts` and `fake-ffmpeg.ts` (on `PATH` as `fixtures/bin/ffmpeg`). Never run a real model, a real browser or a real Neon project from tests.
