#!/usr/bin/env node
import readline from 'node:readline/promises';
import { parseArgs } from 'node:util';
const [cmd = 'open', ...rest] = process.argv.slice(2);
const HELP = `Undoall: one undo button for every coding agent.

  undoall                 open the timeline in your browser
  undoall setup           connect Claude Code and Codex on this computer
  undoall setup --config <folder>   the same for a second Claude Code account
  undoall list            steps in this folder, newest first
  undoall show 1          files changed by step 1
  undoall undo [1]        undo that step (the newest one if you give no number)
  undoall undo 1 --file a.js     only bring back that file
  undoall back 3          return the whole folder to how it was before step 3
  undoall watch           save steps for an agent that is not Claude Code or Codex
  undoall run -- <agent>  start an agent and save steps while it runs
  undoall clean           delete snapshots older than 30 days
  undoall remove          disconnect from Claude Code and Codex

Add --yes to skip the question, --force to also replace files you edited later.
Every undo is a step too, so you can undo the undo.`;
const out = s => process.stdout.write(s + '\n');
async function main() {
  if (cmd === 'hook') { let raw = ''; for await (const c of process.stdin) raw += c; const { hook } = await import('../src/hook.mjs'); const r = await hook(rest[0], raw); if (r) process.stdout.write(r); return 0; }
  if (['help', '--help', '-h'].includes(cmd)) { out(HELP); return 0; }
  if (['version', '--version', '-v'].includes(cmd)) { const { readFileSync } = await import('node:fs'); out(JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version); return 0; }
  const S = await import('../src/steps.mjs'), W = await import('../src/words.mjs');
  if (cmd === 'run') { const c = rest[0] === '--' ? rest.slice(1) : rest; if (!c.length) throw new Error('Which agent? For example: undoall run -- opencode'); return (await import('../src/watch.mjs')).watch(process.cwd(), { command: c }); }
  const { values: o, positionals: a } = parseArgs({ args: rest, allowPositionals: true, options: { yes: { type: 'boolean', short: 'y' }, force: { type: 'boolean' }, file: { type: 'string', multiple: true }, quiet: { type: 'boolean' }, 'no-open': { type: 'boolean' }, config: { type: 'string' } } });
  if (cmd === 'open') { await (await import('../src/server.mjs')).open({ cwd: process.cwd(), launch: !o['no-open'] }); return 0; }
  if (cmd === 'serve') { await (await import('../src/server.mjs')).serve(); return null; }
  if (cmd === 'warm') { await S.warm(process.cwd()); return 0; }
  if (cmd === 'setup') {
    const M = await import('../src/setup.mjs'); if (o.config) M.addFolder(o.config); const r = M.setup(a[0]); if (!r.length) { out('I found no Claude Code or Codex on this computer. Use `undoall watch` in your project instead.'); return 1; }
    for (const t of r) out(t.ok ? `✓ ${t.name} is connected (${t.file})` : `✗ ${t.name}: ${t.error}`); if (r.some(t => t.ok)) out('\nRestart any agent that is already open.'); if (r.some(t => t.ok && t.key === 'codex')) out('Codex asks you to approve new hooks: type /hooks in Codex and trust the Undoall ones. Until then it saves nothing.'); return r.every(t => t.ok) ? 0 : 1;
  }
  if (cmd === 'remove') { const r = (await import('../src/setup.mjs')).remove(); out(r.length ? r.map(t => t.ok ? `✓ Disconnected from ${t.name}` : `✗ ${t.name}: ${t.error}`).join('\n') : 'Nothing was connected.'); out('Your snapshots are still in ~/.undoall. Delete that folder if you no longer want them.'); return 0; }
  if (cmd === 'clean') { const r = await S.clean(); if (!o.quiet) out(`Deleted ${r.steps} old steps and freed ${(r.bytes / 1e6).toFixed(1)} MB.`); return 0; }
  if (cmd === 'watch') return (await import('../src/watch.mjs')).watch(process.cwd());
  const root = S.resolveRoot(process.cwd()), all = S.listSteps(root).filter(s => s.open || s.touched).reverse();
  const pick = n => { if (!all.length) throw new Error('No steps are saved for this folder yet.'); if (n === undefined) { const s = all.find(s => s.kind !== 'undo' && !s.undoneBy); if (!s) throw new Error('There is nothing left to undo.'); return s; } const s = /^\d+$/.test(n) && all[n - 1]; if (!s) throw new Error(`There is no step ${n}. Type: undoall list`); return s; };
  if (cmd === 'list') { if (!all.length) { out('No steps are saved for this folder yet.'); return 0; } all.slice(0, 30).forEach((s, i) => out(`${String(i + 1).padStart(3)}  ${W.ago(s.at).padEnd(11)} ${W.title(s).slice(0, 70)}\n     ${' '.repeat(11)} ${s.kind === 'agent' ? W.agentName(s.agent) + ': ' : ''}${W.summary(s.open ? null : s.counts)}${s.undoneBy ? ' (undone)' : ''}`)); return 0; }
  if (cmd === 'show') { const s = pick(a[0]), { changes } = await S.stepChanges(root, s.id); out(W.title(s)); for (const c of changes) if (c.before?.t !== 'd' && c.after?.t !== 'd') out(`  ${c.kind.padEnd(8)} ${c.path}`); return 0; }
  if (cmd === 'undo' || cmd === 'back') {
    const s = pick(cmd === 'back' && !a[0] ? 'none' : a[0]), opt = { id: s.id, mode: cmd === 'back' ? 'back' : 'step', paths: o.file, force: o.force }, p = await S.preview(root, opt);
    out(cmd === 'back' ? `Going back to before: ${W.title(s)}` : `Undoing: ${W.title(s)}`); for (const w of p.writes) out(`  ${w.how.padEnd(11)} ${w.path}`); for (const w of p.stuck) out(`  left alone  ${w.path}  (${W.why(w.why)})`);
    if (!p.writes.length) { out('There is nothing to change.'); return p.stuck.length ? 1 : 0; }
    if (!o.yes) { if (!process.stdin.isTTY) { out('Nothing was changed. Add --yes to do it.'); return 1; } const r = readline.createInterface({ input: process.stdin, output: process.stdout }), x = await r.question('Do it? (y/n) '); r.close(); if (!/^y/i.test(x.trim())) { out('Nothing was changed.'); return 0; } }
    const r = await S.undo(root, opt); out(`Done: ${r.done.length} ${r.done.length === 1 ? 'file' : 'files'}. To reverse this: undoall undo 1`); for (const w of r.stuck) if (!p.stuck.some(x => x.path === w.path)) out(`  left alone  ${w.path}  (${W.why(w.why)})`); return r.stuck.length ? 1 : 0;
  }
  throw new Error(`I don't know "${cmd}". Type: undoall help`);
}
main().then(c => { if (c !== null) process.exitCode = c; }, e => { if (cmd === 'hook') return; process.stderr.write((process.env.UNDOALL_DEBUG ? e.stack : e.message) + '\n'); process.exitCode = 1; });
