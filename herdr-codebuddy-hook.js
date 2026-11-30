#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const EVENTS = {
  SessionStart: { matcher: 'startup|resume|clear|compact', state: 'idle' },
  UserPromptSubmit: { state: 'working' },
  PreToolUse: { state: 'working' },
  PostToolUse: { state: 'working' },
  PostToolUseFailure: { state: 'working' },
  PermissionDenied: { state: 'working' },
  Stop: { state: 'idle' },
  StopFailure: { state: 'idle' },
  Notification: { matcher: 'permission_prompt', state: 'blocked' },
  // /clear: stay silent, or this report races SessionStart(clear) and drops its seq.
  SessionEnd: {},
};
const SESSION_ID = /^[a-zA-Z0-9][a-zA-Z0-9:_-]*$/;

function decide(event) {
  const name = event?.hook_event_name;
  if (!Object.hasOwn(EVENTS, name)) return null;
  if (name === 'Notification' && event.notification_type !== 'permission_prompt') return null;
  if (name === 'SessionEnd' && event.reason === 'clear') return null;
  const state = name === 'SessionStart' && event.source === 'compact' ? 'working' : EVENTS[name].state;
  const sessionId = name === 'SessionStart' && typeof event.session_id === 'string' && SESSION_ID.test(event.session_id) ? event.session_id : null;
  return { name, state, sessionId, message: name === 'Notification' ? 'CodeBuddy permission required' : null };
}

function currentSeq() {
  return (BigInt(Date.now()) * 1000000n + process.hrtime.bigint() % 1000000n).toString();
}

function buildArgs(report, paneId, seq = currentSeq()) {
  const { state, sessionId, message } = report;
  const args = ['pane', state ? 'report-agent' : 'release-agent', paneId, '--source', 'custom:codebuddy', '--agent', 'codebuddy', '--seq', String(seq)];
  if (state) args.push('--state', state);
  if (sessionId) args.push('--agent-session-id', sessionId, '--', 'codebuddy', '--resume', sessionId);
  if (message) args.push('--message', message);
  return args;
}

async function main() {
  const { HERDR_ENV, HERDR_PANE_ID: pane, HERDR_BIN_PATH: bin } = process.env;
  if (HERDR_ENV !== '1' || !pane || !bin) return;
  let event;
  try { event = JSON.parse(fs.readFileSync(0, 'utf8')); } catch { return; }
  const report = decide(event); if (!report) return; const args = buildArgs(report, pane);
  if (process.env.HERDR_CODEBUDDY_DRY_RUN === '1') return console.log(JSON.stringify({ binary: bin, args }));

  // Detached so a slow Herdr never holds up the turn; awaiting spawn/error only learns whether exec happened.
  const { spawn } = require('node:child_process');
  const child = spawn(bin, args, { detached: true, stdio: 'ignore', windowsHide: true });
  await new Promise(resolve => {
    child.once('spawn', resolve);
    child.once('error', error => {
      // Herdr's contract says to ignore failures; one log line explains a dead binary.
      try {
        fs.appendFileSync(`${require('node:os').homedir()}/.codebuddy/hooks/herdr-codebuddy.log`, `${new Date().toISOString()} ${report.name}: spawn ${JSON.stringify(bin)} failed (${error.code || error.message})\n`);
      } catch {}
      resolve();
    });
  });
  child.unref();
}

module.exports = { EVENTS, decide, buildArgs, currentSeq };
if (require.main === module) main().catch(() => {});
