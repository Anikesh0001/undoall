// Adds (and removes) the hooks. Other settings are never touched, and the old file is kept next to the new one.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HOME, ensureHome, readJson, writeJson } from './store.mjs';

const MARK = 'undoall-hook', pkg = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const claudeDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), codexDir = () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
export const targets = () => [
  { key: 'claude', name: 'Claude Code', dir: claudeDir(), file: path.join(claudeDir(), 'settings.json'), events: ['SessionStart', 'UserPromptSubmit', 'Stop', 'SessionEnd', ...(newClaude() ? ['Interrupt'] : [])] },
  { key: 'codex', name: 'Codex', dir: codexDir(), file: path.join(codexDir(), 'hooks.json'), events: ['SessionStart', 'UserPromptSubmit', 'Stop', 'Interrupt', 'SessionEnd'] },
  // Extra settings folders, for people who keep several Claude Code accounts.
  ...readJson(extraFile(), []).filter(d => d !== claudeDir()).map(d => ({ key: 'claude', name: `Claude Code in ${d.replace(os.homedir(), '~')}`, dir: d, file: path.join(d, 'settings.json'), events: ['SessionStart', 'UserPromptSubmit', 'Stop', 'SessionEnd', ...(newClaude() ? ['Interrupt'] : [])] }))];
const extraFile = () => path.join(HOME(), 'claude-folders.json');
export function addFolder(d) { const p = path.resolve(d); if (!fs.existsSync(p)) throw new Error(`${p} does not exist.`); ensureHome(); writeJson(extraFile(), [...new Set([...readJson(extraFile(), []), p])]); }
// Older versions of Claude Code do not know the Interrupt event.
let isNew; const newClaude = () => isNew ??= (() => { try { const v = execFileSync('claude', ['--version'], { encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] }).match(/(\d+)\.(\d+)\.(\d+)/).slice(1).map(Number); return v[0] > 2 || (v[0] === 2 && (v[1] > 1 || (v[1] === 1 && v[2] >= 341))); } catch { return false; } })();
const q = s => `'${s.replace(/'/g, `'\\''`)}'`;
function read(file) { let t; try { t = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return {}; throw e; } if (!t.trim()) return {}; let d; try { d = JSON.parse(t); } catch { throw new Error(`${file} is not plain JSON, so I left it alone.`); } if (!d || typeof d !== 'object' || Array.isArray(d) || (d.hooks && (typeof d.hooks !== 'object' || Array.isArray(d.hooks)))) throw new Error(`${file} has an unexpected shape, so I left it alone.`); return d; }
function write(file, data) { let real = file, mode = 0o600; try { real = fs.realpathSync(file); mode = fs.statSync(real).mode & 0o777; fs.copyFileSync(real, real + '.before-undoall'); } catch { } const t = real + '.undoall-tmp'; fs.writeFileSync(t, JSON.stringify(data, null, 2) + '\n', { mode }); fs.renameSync(t, real); }
function strip(d) { if (!d.hooks) return false; let hit = false; for (const ev of Object.keys(d.hooks)) { if (!Array.isArray(d.hooks[ev])) continue; d.hooks[ev] = d.hooks[ev].map(g => { if (!Array.isArray(g?.hooks)) return g; const h = g.hooks.filter(h => !String(h?.command || '').includes(MARK)); if (h.length === g.hooks.length) return g; hit = true; return h.length ? { ...g, hooks: h } : null; }).filter(Boolean); if (!d.hooks[ev].length) delete d.hooks[ev]; } if (hit && !Object.keys(d.hooks).length) delete d.hooks; return hit; }

export function installFiles() { // a fixed copy, so the hooks keep working after npx cleans up or Node is updated
  ensureHome(); const app = path.join(HOME(), 'app'), fresh = app + '.new';
  if (path.resolve(pkg) !== path.resolve(app)) { fs.rmSync(fresh, { recursive: true, force: true }); fs.mkdirSync(fresh, { recursive: true }); for (const x of ['bin', 'src', 'package.json']) fs.cpSync(path.join(pkg, x), path.join(fresh, x), { recursive: true }); fs.rmSync(app, { recursive: true, force: true }); fs.renameSync(fresh, app); }
  const sh = path.join(HOME(), MARK);
  fs.writeFileSync(sh, `#!/bin/sh\n# Undoall: saves a snapshot around each agent request. Never blocks the agent.\nfor n in ${q(process.execPath)} "$(command -v node 2>/dev/null)" /opt/homebrew/bin/node /usr/local/bin/node /usr/bin/node; do\n  if [ -x "$n" ]; then "$n" ${q(path.join(app, 'bin', 'undoall.mjs'))} hook "$1" 2>/dev/null; exit 0; fi\ndone\nexit 0\n`, { mode: 0o755 }); fs.chmodSync(sh, 0o755); return sh;
}
export function setup(only) {
  isNew = undefined;
  const list = targets().filter(t => (!only || t.key === only) && fs.existsSync(t.dir)); if (!list.length) return []; const sh = installFiles();
  return list.map(t => { try { const d = read(t.file), old = JSON.stringify(d); strip(d); d.hooks ||= {}; for (const ev of t.events) (d.hooks[ev] ||= []).push({ hooks: [{ type: 'command', command: `${q(sh)} ${t.key}`, timeout: 60 }] }); if (JSON.stringify(d) !== old) write(t.file, d); return { ...t, ok: true }; } catch (e) { return { ...t, ok: false, error: e.message }; } });
}
export function remove() { return targets().map(t => { try { const d = read(t.file); if (!strip(d)) return null; write(t.file, d); return { ...t, ok: true }; } catch (e) { return { ...t, ok: false, error: e.message }; } }).filter(Boolean); }
export function connected() { isNew ??= false; return targets().map(t => { let on = false; try { on = JSON.stringify(read(t.file).hooks || {}).includes(MARK); } catch { } return { key: t.key, name: t.name, installed: fs.existsSync(t.dir), on }; }); }
