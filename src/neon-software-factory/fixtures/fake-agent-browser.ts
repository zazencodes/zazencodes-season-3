#!/usr/bin/env node
// Test fixture: a stand-in for the agent-browser subset the factory and the video role use. It starts no
// browser. Each session (AGENT_BROWSER_SESSION) is a JSON file in FAKE_AGENT_BROWSER_STATE, and every call
// is appended to calls.jsonl there so tests can check the order.
//
//   open <url> | set viewport <w> <h> | snapshot -i
//   click|fill|select|press|hover|scroll ... | record start <file> --fps <n> --cursor | record stop | close
//
// FAKE_AGENT_BROWSER_FAIL names one command that fails.
import fs from 'node:fs';
import path from 'node:path';

type Session = { url: string | null; viewport: string | null; recording: string | null };

const args = process.argv.slice(2);
const STATE = process.env.FAKE_AGENT_BROWSER_STATE ?? die('FAKE_AGENT_BROWSER_STATE is not set');

function die(message: string): never {
  process.stderr.write(`✗ ${message}\n`);
  process.exit(1);
}

const name = process.env.AGENT_BROWSER_SESSION ?? die('AGENT_BROWSER_SESSION is not set');
fs.mkdirSync(STATE, { recursive: true });
fs.appendFileSync(path.join(STATE, 'calls.jsonl'), JSON.stringify({ session: name, args, allowed: process.env.AGENT_BROWSER_ALLOWED_DOMAINS ?? null }) + '\n');
if (process.env.FAKE_AGENT_BROWSER_FAIL === args[0]) die(`simulated ${args[0]} failure`);

const file = path.join(STATE, `${name}.json`);
const session: Session = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { url: null, viewport: null, recording: null };
const save = () => fs.writeFileSync(file, JSON.stringify(session));
const needPage = () => session.url ?? die('No page is open');

switch (args[0]) {
  case 'open': {
    const url = new URL(args[1]);
    const allowed = (process.env.AGENT_BROWSER_ALLOWED_DOMAINS ?? '').split(',').filter(Boolean);
    if (allowed.length && !allowed.includes(url.hostname)) die(`Domain '${url.hostname}' is not in the allowed domains list`);
    session.url = url.href;
    save();
    console.log(`✓ \n  ${url.href}`);
    break;
  }
  case 'set':
    if (args[1] !== 'viewport') die(`fake agent-browser: unsupported set ${args[1]}`);
    session.viewport = `${args[2]}x${args[3]}`;
    save();
    console.log('✓ Done');
    break;
  case 'snapshot':
    console.log(`- heading "Fixture page at ${needPage()}" [level=1, ref=e2]\n- button "Show the feature" [ref=e1]`);
    break;
  case 'click':
  case 'fill':
  case 'select':
  case 'press':
  case 'hover':
  case 'scroll':
    needPage();
    console.log('✓ Done');
    break;
  case 'record':
    if (args[1] === 'start') {
      needPage();
      if (session.recording) die('Already recording');
      session.recording = args[2];
      save();
      console.log(`✓ Recording started: ${args[2]} (30 fps)`);
    } else if (args[1] === 'stop') {
      const out = session.recording ?? die('Not recording');
      fs.writeFileSync(out, `fixture recording of ${session.url}\n`);
      session.recording = null;
      save();
      console.log(`✓ Recording saved to ${out} (30 fps)`);
    } else die(`fake agent-browser: unsupported record ${args[1]}`);
    break;
  case 'close':
    fs.rmSync(file, { force: true });
    console.log('✓ Browser closed');
    break;
  default:
    die(`fake agent-browser: unsupported command ${args[0]}`);
}
