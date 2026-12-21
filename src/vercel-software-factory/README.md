# Vercel Software Factory

A standalone local web dashboard that runs coding jobs in Vercel Sandbox with fx and Vercel AI Gateway, turning feature requests for any local Git repository into reviewed branches.

## Install

Install this factory as **its own standalone project** in a new folder on your computer, not inside an existing repository. Once it is running, you can use it across any clean Git repo on your machine and trigger jobs from your coding agent with the included `software-factory` skill.

Open your coding agent in a new directory (or ask it to create one) and paste:

```text
Install this standalone Vercel Software Factory into a new directory on my computer, connect it to Vercel, verify it, and start the dashboard:

https://github.com/zazencodes/zazencodes-season-3/tree/main/src/vercel-software-factory
```

**Coding agents:** follow [`INSTALL.md`](INSTALL.md) for the file list, Vercel credential setup, skill linking, verification commands, and operational limits.

![Vercel Software Factory dashboard showing a new job form, five-stage pipeline, factory architecture diagram, and job history](docs/screenshots/dashboard.png)

## Tech stack

- **[Vercel AI Gateway](https://vercel.com/ai-gateway)** — provider-agnostic model routing, per-stage fallback chains, and free or paid models from one catalog
- **[Vercel Sandbox](https://vercel.com/sandbox)** — one isolated Linux VM per job, billed only for Active CPU time used
- **[fx](https://fx.sh)** — Vercel Labs' open-source coding agent running each stage inside the sandbox
- **Node.js 24+, TypeScript, Express, SQLite** — local server and job history
- **React + Vite** — local web dashboard

## How it works

### 1. Pick models and fallbacks for each stage

Click any stage in the pipeline (`Spec`, `Build`, `Code review`, `Security review`, or `Edge-case review`) to choose its primary model and ordered fallbacks from the live Vercel AI Gateway catalog, including a **Free only** filter. If a primary model fails or is unavailable, AI Gateway automatically falls back to the next model in your chain.

![Pipeline models modal configured for the Build stage with a primary model and two fallbacks](docs/screenshots/model-chains.png)

### 2. Submit a job for any local repo

Enter the absolute path to any clean Git repository on your computer and describe what you want built, or delegate it from your coding agent using the linked skill. Check **Create a public preview** only if you want a temporary public URL to try out a Vite-compatible web app before approving.

### 3. Follow the pipeline, reviews, and timeline

The factory uploads a snapshot of your repo's committed `HEAD` into a fresh Vercel Sandbox, writes a spec, builds the change, runs your tests, and runs three reviewers in parallel (code, security, and edge cases). Open any job to watch live activity, check automatic AI Gateway failovers, compare Active CPU against wall time, and read the reports and diff.

![Job 003 detail view showing passed checks, stage timeline with automatic fallback, and Active CPU usage](docs/screenshots/job-timeline.png)

### 4. Accept or discard

- **Accept** saves the reviewed patch onto a new local branch (such as `factory/job-003`) without touching your current branch or working tree, or applies it directly to your working tree if you prefer. Nothing is pushed automatically.
- **Discard** stops any running work and clears the local patch and reports while keeping a summary in history.

## License

[GPLv3](../../LICENSE). You can use, modify and share this code, and any version you distribute must also be released under GPLv3.

<p align="center">
  <a href="https://zazencodes.com/?utm_source=github&utm_medium=referral&utm_campaign=vercel-software-factory">
    <img
      src="docs/assets/zazencodes-banner.png"
      alt="ZazenCodes: Engineering for the Agentic Era"
      width="100%"
    >
  </a>
  <br>
  Created by <a href="https://zazencodes.com/">ZazenCodes</a>
</p>
