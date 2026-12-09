# Videos

The factory can record a short video of a job's preview, showing the feature the job built. Videos ship with every install and stay off until they are set up: `video.enabled` in `factory/factory.json` is `false`, and the rest of the factory never needs them. They need two programs on the machine that runs `software-factory serve`:

- [agent-browser](https://github.com/vercel-labs/agent-browser), a browser command line for agents, with the Chrome it downloads. It drives the preview and records it.
- [ffmpeg](https://ffmpeg.org) with the `libx264` and `libvpx` encoders. agent-browser records through it, and the factory uses it to cut the pauses out of each recording.

While `video.enabled` is `false`, **Record video** on the dashboard shows a prompt to paste into a coding agent. That prompt points the agent here.

## Set up

These steps are written for a coding agent setting up videos for a user. Do them in order and stop at the first one that fails.

1. **agent-browser.** Install it globally and download its Chrome:

   ```bash
   npm install -g agent-browser
   agent-browser install              # on Linux: agent-browser install --with-deps
   ```

   If `agent-browser` is already installed, keep that install.

2. **ffmpeg.** It must be on `PATH` as `ffmpeg`, because agent-browser looks for it there.

   ```bash
   brew install ffmpeg                # macOS
   sudo apt-get install -y ffmpeg     # Debian and Ubuntu
   ```

3. **Checks.** Each of these must pass:

   ```bash
   agent-browser --version                 # use video.command from factory.json in place of agent-browser
   agent-browser doctor --offline --quick  # must exit 0: Chrome is installed
   ffmpeg -hide_banner -encoders           # the list must include libx264 and libvpx
   ```

4. **Turn videos on.** In `factory/factory.json` in the target repo, set `video.enabled` to `true`. Change `video.command` only if agent-browser does not run as `agent-browser` on this machine, for example `["npx", "agent-browser"]`. Leave `video.recordEveryJob` as it is unless the user asked for a video of every job.

5. **Finish.** Commit `factory/factory.json` in the target repo and restart `software-factory serve`: it reads the settings when it starts. Then report what you installed, with versions, and the output of the checks.

## Record a video

- **One job:** open the job on the dashboard and choose **Record video**, or run `software-factory video <job>`. The job must be waiting for your decision, with its preview running.
- **Every job:** set `video.recordEveryJob` to `true` as well. Each job then records a video as soon as its preview is ready. It needs `video.enabled`: `factory.json` fails validation with `recordEveryJob` on and videos off.

A take goes through these steps, all visible on the job's **Video** tab while they run:

1. **Opening.** The factory opens the preview in a headless browser at `video.viewport` and starts recording.
2. **Recording.** A Pi session with the video worker's model (see **Models** on the board) and the `video.md` role prompt shows the feature, using `bash` to run agent-browser. Its conversation streams live under **Conversations**, one tool call per browser action.
3. **Trimming.** The factory stops the recording and closes the browser. ffmpeg drops the frames where nothing changes, cuts every pause to at most a second, and holds the last frame for two seconds.
4. **Done.** The video plays on the Video tab with Pi's one-line description.

Record again whenever you like: every take is kept, and the newest one supersedes the others. A take recorded before **Update from main** stays listed with the commit it shows.

## When a take fails

A take fails when a program has gone missing since setup (the take shows that program's own error), the preview does not answer, agent-browser or ffmpeg fails, the Pi session fails or times out (`pi.timeoutMinutes`), or the video session changed the job's worktree. The job itself stays ready for your decision. The Video tab shows the error, the take's command log and its conversation; choose **Record again**.

While a take is running, **Approve** and **Update from main** wait for it, since both stop the preview. **Discard** stops the take.

## Where things go

- `.factory/jobs/<job>/videos/<take>.mp4`: the videos, H.264, served by the dashboard.
- `.factory/jobs/<job>/sessions/video-<take>.jsonl`: the redacted conversation.
- `.factory/jobs/<job>/logs/video-<take>.log`: the redacted agent-browser and ffmpeg output.

The browser runs in its own agent-browser session per job (`factory-<job>`) and may only load `localhost` and `127.0.0.1`. The video session gets the factory's environment without the job's database connection string. Text it produces is masked like every other session. Pixels cannot be masked: the video shows whatever the preview shows.
