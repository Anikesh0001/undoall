// For agents without hooks. Saves a step each time the folder has been quiet for a moment.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { mark, resolveRoot } from './steps.mjs';
import { summary } from './words.mjs';
export async function watch(cwd, { command, quiet = 2500, say = console.error } = {}) {
  const root = resolveRoot(cwd), agent = command ? command[0].split('/').at(-1) : 'watch'; await mark({ cwd: root, agent }); let t, busy = Promise.resolve();
  const look = () => busy = busy.then(async () => { const s = await mark({ cwd: root, agent }); if (s && !command) say(`Saved: ${summary(s.counts)}`); }).catch(e => { if (!command) say(e.message); });
  const w = fs.watch(root, { recursive: true }, (_, f) => { if (f && /(^|\/)(\.git|node_modules)(\/|$)/.test(f)) return; clearTimeout(t); t = setTimeout(look, quiet); }); w.on('error', e => say(e.message));
  const stop = async () => { clearTimeout(t); w.close(); await look(); };
  if (!command) { say(`Watching ${root}. Press Ctrl+C to stop.`); await new Promise(r => { process.once('SIGINT', r); process.once('SIGTERM', r); }); await stop(); return 0; }
  const keep = () => { }; process.on('SIGINT', keep); const child = spawn(command[0], command.slice(1), { cwd, stdio: 'inherit' });
  const code = await new Promise((ok, no) => { child.on('error', no); child.on('exit', (c, s) => ok(c ?? (s ? 1 : 0))); }).finally(stop); process.off('SIGINT', keep); return code;
}
