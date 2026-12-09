---
name: factory-mode
description: Factory mode for this project's software factory. Use when the user turns factory mode on or off ("factory mode on", "start the software factory", "factory mode off", "stop the factory"), and for every feature or change request while factory mode is on. Each request becomes a factory job with its own worktree, Neon branch, reviews and preview, instead of an edit in the main checkout.
---

# Factory mode

The software factory is installed in this repo, in `factory/`. In factory mode you hand feature work to the factory and report back. You never build features in the main checkout yourself. Run every command from the repo root. If a command fails, tell the user its error and stop.

## Turn it on

When the user says "factory mode on", asks you to start the software factory, or calls this skill:

1. Run `software-factory start`. It starts the factory in the background, or reports that it is already running, and prints the dashboard URL.
2. Open the dashboard URL in the user's browser: `open <url>` on macOS, `xdg-open <url>` on Linux.
3. Tell the user that factory mode is on, with the dashboard URL.

Factory mode stays on for the rest of this conversation, until the user turns it off.

If `start` fails because Pi has no key for its model, ask the user to add the key to `factory/.env` themselves, for example `OPENAI_API_KEY=...`, then run `start` again. Never ask for a key, and never read or print `factory/.env`.

## While it is on

- **Every feature or change request becomes a job.** Don't edit the main checkout. Submit all the requests the user gives you in one command, so they run side by side:

  ```bash
  software-factory submit --text "<short title>

  <the request in the user's words, plus anything they told you that the builder needs>" --text "<next request>"
  ```

  The first line of each `--text` is the job's title. To submit issue files, pass their paths: `software-factory submit issues/003-plan-tabs.md`.
- **After submitting**, tell the user each job id and the dashboard URL, where they can watch every Pi session live.
- **Follow the jobs** with `software-factory wait <job>...`. It prints each job's progress and returns when every job is waiting for a decision, waiting for spec approval, failed, merged or discarded. It can take many minutes. Run it in the background if you can, and run it again if your shell stops it early.
- **When a job is ready**, run `software-factory status <job>` and report its worktree, Git branch, Neon branch, preview URL (as a link) and each reviewer's verdict. Then ask whether to approve or discard it.
- **Only when the user says so:**
  - `software-factory approve <job>` merges the job into main, applies its migration to the main database, and removes its worktree, branches, Neon branch and preview. Then run `wait` and report the merge commit from `status`.
  - `software-factory discard <job>` removes the job's worktree, branches, Neon branch and preview without merging.
  - `software-factory update <job>` merges main into the job when an approval reports conflicts. The builder resolves them and the checks and reviews run again. Then run `wait`.
  - `software-factory approve-spec <job>` continues a job that is waiting for spec approval.
  - `software-factory retry <job>` resumes a failed job from the stage it failed in. It works for jobs that failed in spec, review or preview; for any other stage, discard the job and submit it again. Then run `wait`.
  - `software-factory video <job>` records a video of the job's preview. If it prints a setup prompt, show it to the user.
- **When a job fails**, report the stage it failed in and its error from `status`.
- Answering questions and reading code is fine. Edit the main checkout yourself only if the user explicitly asks you to.
- Models and thinking levels are set in the Models section of the dashboard.

## Turn it off

When the user says "factory mode off" or asks you to stop the factory:

1. Run `software-factory stop`. If jobs are still working, it refuses and lists them. Tell the user that stopping now fails those jobs, and run `software-factory stop --force` only if they say so. Jobs waiting for a decision keep their worktrees and Neon branches, and their previews come back when the factory starts again.
2. Tell the user that factory mode is off. From then on, handle requests as usual.
