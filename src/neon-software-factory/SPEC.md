# Local Software Factory

Install the factory against an existing Git project and run several features at once. The dashboard, runner, Pi sessions and app previews run locally. Neon supplies a separate database branch for each task. Keep the workflow and role prompts in the repo so viewers can read and change them.

## From request to preview

1. A Pi session turns a short feature request into a spec. An optional switch pauses for spec approval. For the demo it is off.
2. For every job, pair a Git worktree with a Neon branch, including UI-only work. The builder, checks and preview all use that task’s connection. Start the preview on its own local port. Data changes travel with the code as versioned migrations.
3. Three independent Pi sessions review the candidate in parallel for code quality, security and edge cases. Surface their findings and give the builder a chance to address requested changes.
4. Always pause for a person to inspect the preview and choose approve or discard. Approval merges the reviewed code into main and applies any migration there. Discard removes the temporary resources. Keep concurrent approvals orderly and failures visible.

## What the operator sees

One compact board shows four jobs at a glance. Open a job to inspect its spec, stage, Git and Neon branches, preview link and reviewer verdicts. Each role has a real read-only conversation view showing the prompt, replies, tool activity and results live and after completion. Keep credentials out of transcripts. Use warm neutrals, a single violet accent, IBM Plex Sans and Mono, and labeled status indicators.

Launch Pi as a noninteractive local subprocess and consume its structured output. The user selects a Pi-compatible provider/model. Keep the workflow independent of the model. Separate the reusable factory from the target app and its data.

## The demo

The demo app lives in its own repo, without the factory, and the factory is installed into it on camera. This repo carries no app: it is verified on fixtures only. Give the viewer one documented install path. Cloud deployment and public release can follow separately.
