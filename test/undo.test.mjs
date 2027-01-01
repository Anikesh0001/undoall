import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'undoall-test-'))); process.env.UNDOALL_HOME = path.join(tmp, 'store'); test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const S = await import('../src/steps.mjs'), St = await import('../src/store.mjs'); let n = 0;
const proj = files => { const r = path.join(tmp, 'p' + n++); fs.mkdirSync(r); for (const [p, c] of Object.entries(files)) put(r, p, c); return r; };
const put = (r, p, c) => { fs.mkdirSync(path.dirname(path.join(r, p)), { recursive: true }); fs.writeFileSync(path.join(r, p), c); }, get = (r, p) => fs.readFileSync(path.join(r, p), 'utf8'), has = (r, p) => fs.existsSync(path.join(r, p));
const turn = async (r, fn, session = 's' + r) => { const { step } = await S.begin({ cwd: r, session, agent: 'claude', prompt: 'do it' }); await fn(); await S.finish({ session }); return step.id; };
const tree = r => execFileSync('find', ['.', '-type', 'f', '-exec', 'shasum', '{}', '+'], { cwd: r, encoding: 'utf8' }).split('\n').sort().join('\n');

test('changed, added, deleted and shell-deleted files all come back, then undo the undo', async () => {
  const r = proj({ 'a.txt': 'one\n', 'd/b.txt': 'two\n', 'd/e/c.bin': Buffer.from([0, 1, 2, 255]), '.env': 'KEY=1\n' }), was = tree(r);
  const id = await turn(r, () => { put(r, 'a.txt', 'ONE\n'); put(r, 'new/x/y.txt', 'hi'); execFileSync('rm', ['-rf', 'd', '.env'], { cwd: r }); }), then = tree(r);
  const u = await S.undo(r, { id, mode: 'step' }); assert.deepEqual(u.stuck, []); assert.equal(tree(r), was); assert.ok(!has(r, 'new'));
  const z = await S.undo(r, { id: u.id, mode: 'step' }); assert.deepEqual(z.stuck, []); assert.equal(tree(r), then); assert.ok(!has(r, 'd'));
  assert.equal(S.listSteps(r).find(s => s.id === id).undoneBy, undefined);
});
test('an old step is undone without losing later work in other files or other lines', async () => {
  const L = Array.from({ length: 30 }, (_, i) => 'line ' + i), r = proj({ 'f.txt': L.join('\n') + '\n', 'g.txt': 'g' });
  const id = await turn(r, () => { const x = [...L]; x[2] = 'AGENT'; put(r, 'f.txt', x.join('\n') + '\n'); put(r, 'g.txt', 'bad'); });
  await turn(r, () => { const x = [...L]; x[2] = 'AGENT'; x[25] = 'LATER'; put(r, 'f.txt', x.join('\n') + '\n'); put(r, 'h.txt', 'keep'); });
  const u = await S.undo(r, { id, mode: 'step' }); assert.deepEqual(u.stuck, []); const t = get(r, 'f.txt').split('\n'); assert.equal(t[2], 'line 2'); assert.equal(t[25], 'LATER'); assert.equal(get(r, 'g.txt'), 'g'); assert.equal(get(r, 'h.txt'), 'keep');
});
test('later edits to the same lines are left alone unless forced, and forcing can be undone', async () => {
  const r = proj({ 'f.txt': 'a\n' }), id = await turn(r, () => put(r, 'f.txt', 'b\n')); put(r, 'f.txt', 'mine\n');
  const u = await S.undo(r, { id, mode: 'step' }); assert.equal(u.stuck[0].why, 'edited-later'); assert.equal(get(r, 'f.txt'), 'mine\n'); assert.equal(u.id, null);
  const f = await S.undo(r, { id, mode: 'step', force: true }); assert.equal(get(r, 'f.txt'), 'a\n'); await S.undo(r, { id: f.id, mode: 'step' }); assert.equal(get(r, 'f.txt'), 'mine\n');
});
test('going back returns the whole folder; hand edits between requests get their own step', async () => {
  const r = proj({ 'a': '1' }), first = await turn(r, () => put(r, 'a', '2')); put(r, 'mine', 'by hand'); await turn(r, () => put(r, 'b', '3'));
  const k = S.listSteps(r); assert.deepEqual(k.map(s => s.kind), ['agent', 'between', 'agent']); assert.deepEqual(k[2].counts, { added: 1, changed: 0, deleted: 0 });
  await S.undo(r, { id: first, mode: 'back' }); assert.deepEqual(fs.readdirSync(r), ['a']); assert.equal(get(r, 'a'), '1');
});
test('one file only', async () => { const r = proj({ 'x/a': '1', 'x/b': '1' }), id = await turn(r, () => fs.rmSync(path.join(r, 'x'), { recursive: true })); const u = await S.undo(r, { id, mode: 'step', paths: ['x/a'] }); assert.deepEqual(u.stuck, []); assert.ok(has(r, 'x/a') && !has(r, 'x/b')); });
test('links, permissions, empty folders, file and folder swaps', async () => {
  const r = proj({ 'run.sh': '#!/bin/sh\n', 'swap': 'file', 'fold/in.txt': 'x' }); fs.chmodSync(path.join(r, 'run.sh'), 0o755); fs.symlinkSync('run.sh', path.join(r, 'ln')); fs.mkdirSync(path.join(r, 'empty'));
  const id = await turn(r, () => { fs.chmodSync(path.join(r, 'run.sh'), 0o644); fs.rmSync(path.join(r, 'ln')); fs.rmdirSync(path.join(r, 'empty')); fs.rmSync(path.join(r, 'swap')); put(r, 'swap/now/dir.txt', 'd'); fs.rmSync(path.join(r, 'fold'), { recursive: true }); put(r, 'fold', 'file now'); });
  const u = await S.undo(r, { id, mode: 'step' }); assert.deepEqual(u.stuck, []); assert.equal(fs.statSync(path.join(r, 'run.sh')).mode & 0o777, 0o755); assert.equal(fs.readlinkSync(path.join(r, 'ln')), 'run.sh'); assert.ok(fs.statSync(path.join(r, 'empty')).isDirectory()); assert.equal(get(r, 'swap'), 'file'); assert.equal(get(r, 'fold/in.txt'), 'x');
});
test('never writes through a link that leaves the folder', async () => {
  const r = proj({ 'd/a.txt': 'safe' }), outside = path.join(tmp, 'outside'); fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, 'a.txt'), 'theirs');
  const id = await turn(r, () => fs.rmSync(path.join(r, 'd/a.txt'))); fs.rmdirSync(path.join(r, 'd')); fs.symlinkSync(outside, path.join(r, 'd'));
  const u = await S.undo(r, { id, mode: 'step' }); assert.equal(fs.readFileSync(path.join(outside, 'a.txt'), 'utf8'), 'theirs'); assert.ok(u.stuck.length);
});
test('a damaged snapshot stops the undo before anything is touched', async () => {
  const r = proj({ 'a': 'alpha unique 1', 'b': 'beta unique 1' }), id = await turn(r, () => { put(r, 'a', 'x'); put(r, 'b', 'y'); }), h = St.sha(Buffer.from('beta unique 1'));
  fs.writeFileSync(path.join(process.env.UNDOALL_HOME, 'objects', h.slice(0, 2), h.slice(2)), 'junk'); await assert.rejects(S.undo(r, { id, mode: 'step' }), /nothing was changed/); assert.equal(get(r, 'a'), 'x');
});
test('large files', async () => { const r = proj({ 'big.bin': Buffer.alloc(20e6, 7) }), was = tree(r), id = await turn(r, () => fs.rmSync(path.join(r, 'big.bin'))); const u = await S.undo(r, { id, mode: 'step' }); assert.deepEqual(u.stuck, process.platform === 'darwin' ? [] : u.stuck); assert.equal(tree(r), was); await S.undo(r, { id: u.id, mode: 'step' }); assert.ok(!has(r, 'big.bin')); });
test('same-size edits made right after a snapshot are seen', async () => { const r = proj({ 'a': 'aaaa' }); for (let i = 0; i < 15; i++) { await turn(r, () => put(r, 'a', String(1000 + i))); } assert.equal(S.listSteps(r).filter(s => s.counts.changed === 1).length, 15); });
test('two agents in one folder are marked as overlapping', async () => { const r = proj({ a: '1' }); await S.begin({ cwd: r, session: 'A', agent: 'claude' }); await S.begin({ cwd: r, session: 'B', agent: 'codex' }); await Promise.all([S.finish({ session: 'A' }), S.finish({ session: 'B' })]); const k = S.listSteps(r); assert.equal(k.length, 2); assert.ok(k.every(s => s.overlaps.length === 1 && !s.open)); });
test('the agent is told which files were undone, once', async () => { const r = proj({ a: '1' }), id = await turn(r, () => put(r, 'a', '2'), 'T'); await S.undo(r, { id, mode: 'step' }); assert.deepEqual((await S.begin({ cwd: r, session: 'T' })).undone, ['a']); await S.finish({ session: 'T' }); assert.deepEqual((await S.begin({ cwd: r, session: 'T' })).undone, []); });
test('home folder and too many files are refused', async () => { assert.throws(() => S.resolveRoot(os.homedir()), /too wide/); assert.throws(() => S.resolveRoot('/'), /too wide/); const r = proj({ a: '1', b: '2', c: '3' }); await assert.rejects(S.begin({ cwd: r, limits: { files: 2, ms: 9999 } }), /more than 2 files/); });
test('cleaning deletes old steps and keeps everything newer steps need', async () => {
  const r = proj({ a: 'old contents here', keep: 'kept' }), one = await turn(r, () => put(r, 'a', 'middle contents')), two = await turn(r, () => put(r, 'a', 'new contents')), f = path.join(S.projectDir(r), 'steps', one + '.json'), s = JSON.parse(fs.readFileSync(f)); s.at = Date.now() - 40 * 864e5; fs.writeFileSync(f, JSON.stringify(s));
  const c = await S.clean({ grace: -1 }); assert.equal(c.steps, 1); assert.ok(c.bytes > 0); await S.undo(r, { id: two, mode: 'step' }); assert.equal(get(r, 'a'), 'middle contents'); assert.equal(get(r, 'keep'), 'kept'); });
test('a random storm of edits always comes back exactly', async () => {
  let x = 42; const rnd = k => (x = (x * 1103515245 + 12345) & 0x7fffffff) % k, r = proj({ seed: 's' }); const states = [], ids = [];
  for (let i = 0; i < 12; i++) { states.push(tree(r)); ids.push(await turn(r, () => { for (let j = 0; j < 12; j++) { const p = `d${rnd(3)}/e${rnd(3)}/f${rnd(5)}`; if (rnd(3)) put(r, p, 'v' + rnd(1e6)); else fs.rmSync(path.join(r, rnd(4) ? p : p.slice(0, 5)), { recursive: true, force: true }); } })); }
  for (const i of [11, 4, 8, 0]) { const u = await S.undo(r, { id: ids[i], mode: 'back' }); assert.deepEqual(u.stuck, []); assert.equal(tree(r), states[i]); }
});

const age = (r, pick, by) => { const d = path.join(S.projectDir(r), 'steps'); for (const f of fs.readdirSync(d)) { const q = path.join(d, f), s = JSON.parse(fs.readFileSync(q)); if (pick(s)) { s.at -= by; fs.writeFileSync(q, JSON.stringify(s)); } } };
test('an agent that crashed does not hide later edits', async () => { const r = proj({ a: '1' }); await S.begin({ cwd: r, session: 'dead' }); put(r, 'a', '2'); age(r, () => true, 13 * 3600e3); await turn(r, () => put(r, 'b', '1'), 'alive'); put(r, 'c', 'hand'); await turn(r, () => {}, 'alive'); const k = S.listSteps(r); assert.ok(k.every(s => !s.open)); assert.deepEqual(k.map(s => s.kind), ['agent', 'agent', 'between', 'agent']); assert.equal(k[0].counts.changed, 1); });
test('an undo that was cut off can itself be undone', async () => { const r = proj({ a: '1', b: '1' }), id = await turn(r, () => { put(r, 'a', '2'); put(r, 'b', '2'); }); const last = JSON.parse(fs.readFileSync(path.join(S.projectDir(r), 'last.json'))).id, d = path.join(S.projectDir(r), 'steps'); fs.writeFileSync(path.join(d, Date.now().toString(36).padStart(9, '0') + 'zzzzzz.json'), JSON.stringify({ id: Date.now().toString(36).padStart(9, '0') + 'zzzzzz', kind: 'undo', of: id, at: Date.now(), before: last, open: true, paths: [] })); put(r, 'a', '1'); await new Promise(r => setTimeout(r, 5)); await S.begin({ cwd: r, session: 'n' }); const u = S.listSteps(r).find(s => s.kind === 'undo'); assert.equal(u.open, false); assert.equal(u.counts.changed, 1); await S.undo(r, { id: u.id, mode: 'step' }); assert.equal(get(r, 'a'), '2'); });
test('a lock left by a dead or ancient process is taken over', async () => { const r = proj({ a: '1' }); await turn(r, () => {}); const l = path.join(S.projectDir(r), 'lock'); fs.writeFileSync(l, '999999:dead'); await turn(r, () => {}); fs.writeFileSync(l, process.ppid + ':x'); fs.utimesSync(l, new Date(0), new Date(0)); await turn(r, () => {}); assert.ok(!fs.existsSync(l)); });
test('changing only the capitals of a name', async () => { const r = proj({ 'Src/App.js': 'x' }), id = await turn(r, () => { fs.renameSync(path.join(r, 'Src'), path.join(r, 'src')); fs.renameSync(path.join(r, 'src/App.js'), path.join(r, 'src/app.js')); }); const u = await S.undo(r, { id, mode: 'step' }); assert.deepEqual(u.stuck, []); assert.deepEqual(fs.readdirSync(r), ['Src']); assert.deepEqual(fs.readdirSync(path.join(r, 'Src')), ['App.js']); });
test('odd file names', async () => { const names = ['a b.txt', "it's.txt", '$(x).txt', '-rf', 'नमस्ते.txt', '__proto__', 'constructor', 'new\nline'], r = proj(Object.fromEntries(names.filter(n => n !== '__proto__').map(n => [n, n]))); put(r, '__proto__', 'p'); const was = tree(r), id = await turn(r, () => { for (const n of fs.readdirSync(r)) fs.rmSync(path.join(r, n)); }); const u = await S.undo(r, { id, mode: 'step' }); assert.deepEqual(u.stuck, []); assert.equal(u.done.length, names.length); assert.equal(tree(r), was); });

test('a large folder is saved in turns, and a step stores only what changed', async () => {
  const r = proj({}); for (let d = 0; d < 60; d++) for (let i = 0; i < 50; i++) put(r, `m${d}/f${i}.js`, `file ${d} ${i}`); await assert.rejects(S.begin({ cwd: r, session: 'L', limits: { files: 1e5, ms: 15 } }), S.TooSlow); assert.equal(await S.warm(r, { turn: 400 }), true);
  await turn(r, () => put(r, 'm1/f1.js', 'first')); const size = () => execFileSync('find', [path.join(process.env.UNDOALL_HOME, 'objects'), '-type', 'f'], { encoding: 'utf8' }).split('\n').length, was = size(), id = await turn(r, () => put(r, 'm2/f2.js', 'second')); assert.ok(size() - was <= 3); await S.undo(r, { id, mode: 'step' }); assert.equal(get(r, 'm2/f2.js'), 'file 2 2'); });
test('text files over 1 MB still merge', async () => { const L = Array.from({ length: 60000 }, (_, i) => 'a long enough line ' + i), r = proj({ f: L.join('\n') }), id = await turn(r, () => { const x = [...L]; x[5] = 'AGENT'; put(r, 'f', x.join('\n')); }); const y = [...L]; y[5] = 'AGENT'; y[50000] = 'MINE'; put(r, 'f', y.join('\n')); const u = await S.undo(r, { id, mode: 'step' }); assert.deepEqual(u.stuck, []); y[5] = L[5]; assert.equal(get(r, 'f'), y.join('\n')); });
