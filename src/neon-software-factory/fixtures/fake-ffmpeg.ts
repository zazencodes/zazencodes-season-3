#!/usr/bin/env node
// Test fixture: a stand-in for the ffmpeg calls the factory makes. Tests put fixtures/bin first on PATH,
// where `ffmpeg` runs this file.
//
//   ... -i <raw> ... <out>              "trims" by copying fixtures/video.mp4, a real two-second H.264 clip
//
// FAKE_FFMPEG_FAIL makes the trim fail. Every trim is appended to FAKE_FFMPEG_LOG when set.
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);

const input = args[args.indexOf('-i') + 1];
const out = args.at(-1)!;
if (!input || !fs.existsSync(input)) {
  process.stderr.write(`${input}: No such file or directory\n`);
  process.exit(1);
}
if (process.env.FAKE_FFMPEG_FAIL) {
  process.stderr.write('simulated ffmpeg failure\n');
  process.exit(1);
}
if (process.env.FAKE_FFMPEG_LOG) fs.appendFileSync(process.env.FAKE_FFMPEG_LOG, JSON.stringify(args) + '\n');
fs.copyFileSync(path.join(import.meta.dirname, 'video.mp4'), out);
