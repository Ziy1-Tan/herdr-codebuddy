#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const { EVENTS } = require('./herdr-codebuddy-hook.js');
const HOOK_NAME = 'herdr-codebuddy-hook.js';
const COMMAND = `node "$HOME/.codebuddy/hooks/${HOOK_NAME}"`;
const isOurs = hook => typeof hook?.command === 'string' && hook.command.includes(HOOK_NAME);
const isPlainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function removeOurHooks(entries) {
  return entries.flatMap(entry => {
    if (!Array.isArray(entry?.hooks)) return [entry];
    const hooks = entry.hooks.filter(hook => !isOurs(hook));
    return hooks.length === entry.hooks.length ? [entry] : hooks.length ? [{ ...entry, hooks }] : [];
  });
}

function main() {
  const action = process.argv[2] || 'install';
  if (action !== 'install' && action !== 'uninstall') throw new Error('Usage: node install.js [install|uninstall]');
  const dir = `${os.homedir()}/.codebuddy`;
  const settingsFile = `${dir}/settings.json`;
  const hookFile = `${dir}/hooks/${HOOK_NAME}`;
  fs.mkdirSync(dir, { recursive: true });
  let original = null, settings = {};
  try { original = fs.readFileSync(settingsFile, 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw new Error(`Cannot read ${settingsFile}: ${error.message}`); }
  if (original !== null) {
    try { settings = JSON.parse(original); }
    catch (error) { throw new Error(`Cannot parse ${settingsFile}: ${error.message}`); }
    if (!isPlainObject(settings)) throw new Error(`${settingsFile} must contain a JSON object`);
  }
  if (settings.hooks !== undefined && !isPlainObject(settings.hooks)) throw new Error('settings.hooks must be an object');
  const hooks = { ...settings.hooks };
  for (const [event, { matcher }] of Object.entries(EVENTS)) {
    const entries = hooks[event] ?? [];
    if (!Array.isArray(entries)) throw new Error(`settings.hooks.${event} must be an array`);
    const remaining = removeOurHooks(entries);
    if (action === 'uninstall') {
      if (remaining.length) hooks[event] = remaining; else delete hooks[event];
    } else {
      const entry = { hooks: [{ type: 'command', command: COMMAND }] };
      if (matcher) entry.matcher = matcher;
      hooks[event] = [...remaining, entry];
    }
  }
  const updated = { ...settings }; if (action === 'install' || Object.keys(hooks).length) updated.hooks = hooks; else delete updated.hooks;
  const changed = JSON.stringify(settings) !== JSON.stringify(updated);
  if (changed) {
    if (original !== null) fs.copyFileSync(settingsFile, `${settingsFile}.herdr-codebuddy-${Date.now()}.bak`);
    const temp = `${settingsFile}.${process.pid}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(updated, null, 2)}\n`, { mode: 0o600 });
    try { fs.renameSync(temp, settingsFile); }
    catch (error) { fs.rmSync(temp, { force: true }); throw error; }
  }
  if (action === 'uninstall') {
    const existed = fs.existsSync(hookFile) || fs.existsSync(`${hookFile}.bak`);
    fs.rmSync(hookFile, { force: true });
    fs.rmSync(`${hookFile}.bak`, { force: true });
    return console.log(changed || existed ? 'Herdr CodeBuddy hooks removed.' : 'Herdr CodeBuddy hooks not installed.');
  }
  fs.mkdirSync(`${dir}/hooks`, { recursive: true });
  const source = `${__dirname}/${HOOK_NAME}`;
  const exists = fs.existsSync(hookFile);
  const replaced = exists && !fs.readFileSync(hookFile).equals(fs.readFileSync(source));
  if (replaced) fs.copyFileSync(hookFile, `${hookFile}.bak`);
  if (replaced || !exists) fs.copyFileSync(source, hookFile);
  console.log(`Herdr CodeBuddy hooks ${changed || replaced ? 'installed' : 'already installed'}. Restart CodeBuddy to load them.`);
}

try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
