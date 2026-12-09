// Videos of a job's preview: agent-browser drives a headless Chrome and records it while a Pi
// session shows the feature, then ffmpeg shortens the idle stretches. Optional: video.enabled in
// factory.json turns videos on, and nothing else in the factory needs agent-browser or ffmpeg.
// docs/videos.md is the setup guide: it installs both, checks them and turns video.enabled on.
//
//   open <previewUrl> → set viewport → record start <n>.raw.webm → Pi session (role video) → record stop → close
//   ffmpeg <n>.raw.webm → <n>.mp4: repeated frames dropped, every still capped at 1 second, last frame held 2 seconds
//
// agent-browser commands and flags checked against agent-browser 0.41.1 (`agent-browser --help`,
// `agent-browser record --help`). agent-browser records through the ffmpeg on PATH, so the factory
// trims with that same `ffmpeg`.
import path from 'node:path';
import type { Config } from './config.ts';
import { FactoryError } from './proc.ts';
import type { Env } from './proc.ts';

export const VIDEO_GUIDE = path.resolve(import.meta.dirname, '../docs/videos.md');
const FPS = 30;
const STILL_SECONDS = 1;
const END_HOLD_SECONDS = 2;

/** Every agent-browser call for a job reaches that job's own browser, and the browser stays on this machine. */
export function browserEnv(env: Env, jobId: string): Env {
  return { ...env, AGENT_BROWSER_SESSION: `factory-${jobId}`, AGENT_BROWSER_ALLOWED_DOMAINS: 'localhost,127.0.0.1' };
}

/** agent-browser arguments for each step the factory runs itself. Pi only drives the page in between. */
export const browserSteps = {
  open: (url: string) => ['open', url],
  viewport: (v: Config['video']['viewport']) => ['set', 'viewport', String(v.width), String(v.height)],
  recordStart: (file: string) => ['record', 'start', file, '--fps', String(FPS), '--cursor'],
  recordStop: ['record', 'stop'],
  close: ['close'],
};

/** ffmpeg: drop frames that repeat the one before, cap each remaining gap at one second, hold the last frame. */
export function trimArgs(raw: string, out: string): string[] {
  const filter = [
    'mpdecimate',
    `setpts='if(eq(N,0),0,PREV_OUTPTS+min(PTS-PREV_INPTS,${STILL_SECONDS}/TB))'`,
    `tpad=stop_mode=clone:stop_duration=${END_HOLD_SECONDS}`,
  ].join(',');
  return [
    'ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-i', raw, '-vf', filter,
    '-fps_mode', 'cfr', '-r', String(FPS), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', out,
  ];
}

/** A video was asked for while video.enabled is off. The dashboard answers with the setup prompt. */
export class VideoNotEnabled extends FactoryError {
  constructor() {
    super('Videos are not set up here: video.enabled is false in factory/factory.json');
  }
}

/** The prompt the dashboard offers when videos are not set up: the user pastes it into their coding agent. */
export function setupPrompt(root: string): string {
  return `Set up videos for the software factory on this machine.

Read the setup guide at ${VIDEO_GUIDE} and follow its "Set up" section.
The target repo is ${root}; its factory settings are in ${path.join(root, 'factory', 'factory.json')}.

When you are done, report what you installed, with versions, and the output of the
guide's checks. Change nothing outside what the guide asks for.
`;
}
