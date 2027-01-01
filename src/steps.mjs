// Steps: what an agent did between a request and its answer, and how to take it back.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { HOME, Refused, TooSlow, clean, diff, ensureHome, getBuffer, loadSnapshot, projectDir, putBuffer, readEntry, readJson, resolveRoot, same, snapshot, verify, withProject, writeJson, writeOut } from './store.mjs';

import { title } from './words.mjs';

const stepFile = (dir, id) => path.join(dir, 'steps', id + '.json');
const save = (dir, s) => { writeJson(stepFile(dir, s.id), s); return s; };
const STALE = 12 * 3600_000;
let tick = 0;
const newId = () => { tick = Math.max(Date.now(), tick + 1); return tick.toString(36).padStart(9, '0') + randomBytes(3).toString('hex'); };
export const readSteps = dir => { let f = []; try { f = fs.readdirSync(path.join(dir, 'steps')); } catch { } return f.filter(x => /^[a-z0-9]+\.json$/.test(x)).sort().map(x => readJson(path.join(dir, 'steps', x))).filter(Boolean); };
export const listSteps = root => readSteps(projectDir(root));
export const listProjects = () => { ensureHome(); return fs.readdirSync(path.join(HOME(), 'projects')).map(d => { const dir = path.join(HOME(), 'projects', d), p = readJson(path.join(dir, 'project.json')); if (!p) return null; const s = readSteps(dir); return { root: p.root, id: d, steps: s.length, at: s.at(-1)?.at || 0, problem: readJson(path.join(dir, 'problem.json')) }; }).filter(Boolean).sort((a, b) => b.at - a.at); };
const sessionFile = id => path.join(HOME(), 'sessions', String(id).replace(/[^\w-]/g, '_').slice(0, 100) + '.json');
const inside = (p, root) => p === root || p.startsWith(root + '/');
const counts = ch => { const f = ch.filter(c => c.before?.t !== 'd' && c.after?.t !== 'd' || (c.before && c.after)), n = k => f.filter(c => c.kind === k).length; return { added: n('added'), changed: n('changed'), deleted: n('deleted') }; };
const total = c => c.added + c.changed + c.deleted;
const remember = (dir, id) => writeJson(path.join(dir, 'last.json'), { id });
function close(dir, s, snap, before) { s.after = snap.id; s.end = Date.now(); s.open = false; const ch = diff(before, snap.map); s.counts = counts(ch); s.touched = ch.length; return save(dir, s); }

/** A request is about to start. Returns { root, step, undone } or throws Refused. */
export async function begin({ cwd, session = 'manual', agent = 'agent', prompt = '', limits }) {
  ensureHome(); let root = resolveRoot(cwd); const known = readJson(sessionFile(session)); if (known && inside(root, known.root) && fs.existsSync(known.root)) root = known.root;
  return withProject(root, async dir => {
    const snap = await snapshot(root, dir, limits), all = readSteps(dir), undone = [], cut = all.some(s => s.open && (s.session === session || s.kind === 'undo' || Date.now() - s.at > STALE));
    for (const s of all.filter(s => s.open && s.session === session)) close(dir, s, snap, await loadSnapshot(s.before));
    // An undo that is still open while we hold the lock was cut off; an agent step this old belongs to a closed terminal.
    for (const s of all.filter(s => s.open && (s.kind === 'undo' || Date.now() - s.at > STALE))) close(dir, s, snap, await loadSnapshot(s.before));
    const others = readSteps(dir).filter(s => s.open), last = readJson(path.join(dir, 'last.json'));
    if (last && last.id !== snap.id && !others.length && !cut) { const b = await loadSnapshot(last.id), c = counts(diff(b, snap.map)); if (total(c)) save(dir, { id: newId(), kind: 'between', at: Date.now(), end: Date.now(), before: last.id, after: snap.id, open: false, counts: c, touched: total(c) }); }
    const mine = all.filter(s => s.session === session).at(-1); if (mine) for (const s of all) if (s.id > mine.id && s.kind === 'undo') undone.push(...(s.paths || []));
    const step = { id: newId(), kind: 'agent', agent, session, prompt: String(prompt).slice(0, 4000), at: Date.now(), before: snap.id, after: null, open: true, counts: null, overlaps: others.map(s => s.id) };
    for (const o of others) { o.overlaps = [...new Set([...(o.overlaps || []), step.id])]; save(dir, o); }
    save(dir, step); remember(dir, snap.id); writeJson(sessionFile(session), { root }); fs.rmSync(path.join(dir, 'problem.json'), { force: true });
    return { root, step, undone: [...new Set(undone)] };
  });
}
/** The agent answered. `final` closes an unfinished step but never stretches a finished one. */
export async function finish({ session = 'manual', final = false, limits }) {
  const known = readJson(sessionFile(session)); if (!known) return null;
  return withProject(known.root, async dir => {
    const all = readSteps(dir), s = all.filter(x => x.session === session).at(-1); if (!s || (!s.open && (final || all.at(-1).id !== s.id))) return null;
    const snap = await snapshot(known.root, dir, limits); close(dir, s, snap, await loadSnapshot(s.before)); remember(dir, snap.id); return s;
  });
}
/** Saves a folder ahead of time, in short turns so that a request never has to wait long. */
export async function warm(cwd, { turn = 12_000, total = 20 * 60_000 } = {}) {
  const root = resolveRoot(cwd), flag = path.join(projectDir(root), 'warming.json'), other = readJson(flag); if (other && Date.now() - other.at < 60_000) return false; ensureHome();
  try { for (const end = Date.now() + total; Date.now() < end;) { try { await withProject(root, async dir => { writeJson(flag, { at: Date.now() }); await snapshot(root, dir, { files: 150_000, ms: turn }); }, 120_000); return true; } catch (e) { if (!(e instanceof TooSlow)) throw e; } await new Promise(r => setTimeout(r, 300)); } } finally { fs.rmSync(flag, { force: true }); }
  return false;
}
export function noteProblem(cwd, message) { try { const root = resolveRoot(cwd), dir = projectDir(root); ensureHome(); fs.mkdirSync(path.join(dir, 'steps'), { recursive: true, mode: 0o700 }); if (!fs.existsSync(path.join(dir, 'project.json'))) writeJson(path.join(dir, 'project.json'), { root }); writeJson(path.join(dir, 'problem.json'), { message, at: Date.now() }); } catch { } }
/** For agents without hooks: save a step whenever the folder has changed. */
export async function mark({ cwd, agent = 'agent', prompt = '', limits }) {
  const root = resolveRoot(cwd); return withProject(root, async dir => {
    const snap = await snapshot(root, dir, limits), last = readJson(path.join(dir, 'last.json')); remember(dir, snap.id); if (!last || last.id === snap.id) return null;
    const ch = diff(await loadSnapshot(last.id), snap.map), c = counts(ch); if (!ch.length) return null;
    return save(dir, { id: newId(), kind: 'watch', agent, prompt, at: Date.now(), end: Date.now(), before: last.id, after: snap.id, open: false, counts: c, touched: ch.length });
  });
}
export async function stepChanges(root, id) {
  const dir = projectDir(root), s = readJson(stepFile(dir, id)); if (!s) throw new Error('That step is no longer saved.');
  const b = await loadSnapshot(s.before), a = s.after ? await loadSnapshot(s.after) : (await withProject(root, d => snapshot(root, d))).map; return { step: s, changes: diff(b, a) };
}

// ---------- undo
const isText = b => !b.subarray(0, 8000).includes(0);
/** Takes one old change out of a file that was edited again later. Returns null if the edits touch the same lines. */
async function merge(cur, after, before) {
  if (![cur, after, before].every(e => e?.t === 'f' && e.s < 4e6)) return null;
  const [c, a, b] = await Promise.all([cur, after, before].map(e => getBuffer(e.h))); if (![c, a, b].every(isText)) return null;
  const t = fs.mkdtempSync(path.join(os.tmpdir(), 'undoall-')); try {
    [['c', c], ['a', a], ['b', b]].forEach(([n, x]) => fs.writeFileSync(path.join(t, n), x, { mode: 0o600 }));
    const out = execFileSync('git', ['merge-file', '-p', 'c', 'a', 'b'], { cwd: t, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64e6 });
    return { t: 'f', h: await putBuffer(out), s: out.length, m: after.m !== before.m ? before.m : cur.m };
  } catch { return null; } finally { fs.rmSync(t, { recursive: true, force: true }); }
}
/** Works out every write before making any. mode: 'step' takes out one step, 'back' returns everything to before it. */
async function plan(root, dir, { id, mode, paths, force }) {
  const s = readJson(stepFile(dir, id)); if (!s) throw new Error('That step is no longer saved.');
  const cur = await snapshot(root, dir), before = await loadSnapshot(s.before), after = mode === 'back' ? cur.map : s.after ? await loadSnapshot(s.after) : cur.map;
  const only = paths && new Set(paths), writes = [], stuck = []; let chosen = diff(before, after);
  if (only) chosen = chosen.filter(c => only.has(c.path) || (c.before?.t === 'd' && !c.after && paths.some(p => p.startsWith(c.path + '/'))));
  for (const c of chosen) {
    const now = cur.map[c.path] || null; if (same(now, c.before)) continue;
    const no = why => stuck.push({ path: c.path, why });
    if (c.before?.t === 'x') { no('not-saved'); continue; }
    if (now?.t === 'x') { no('no-backup'); continue; }
    if (same(now, c.after) || force) { writes.push({ path: c.path, now, to: c.before, how: !c.before ? 'remove' : !now ? 'bring back' : 'restore' }); continue; }
    const m = await merge(now, c.after, c.before); if (!m) no('edited-later'); else if (!same(m, now)) writes.push({ path: c.path, now, to: m, how: 'merge' });
  }
  return { s, cur, writes, stuck };
}
const publicPlan = p => ({ writes: p.writes.filter(w => w.to?.t !== 'd' && (w.to || w.now.t !== 'd')).map(w => ({ path: w.path, how: w.how })), stuck: p.stuck });
export const preview = (root, o) => withProject(root, async dir => publicPlan(await plan(root, dir, o)));

async function safeParent(root, rel) { // never follow a link out of the folder
  let p = root; for (const part of rel.split('/').slice(0, -1)) { p = path.join(p, part); const s = await fsp.lstat(p).catch(() => null); if (!s) { await fsp.mkdir(p); } else if (!s.isDirectory()) throw new Error('blocked'); }
}
async function unchanged(full, now) { // is the file still exactly what was just saved?
  const s = await fsp.lstat(full, { bigint: true }).catch(e => { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null; throw e; });
  if (!s || !now) return !s && !now; if (now.t === 'd') return s.isDirectory(); if (s.isDirectory()) return false; return same(await readEntry(full, s), now);
}
export async function undo(root, o) {
  return withProject(root, async dir => {
    const p = await plan(root, dir, o), { s, cur, writes, stuck } = p, done = [];
    for (const w of writes) if (w.to?.t === 'f') { try { await verify(w.to); } catch { throw new Error(`The saved copy of ${w.path} can't be read, so nothing was changed.`); } }
    // Write the record first: if the computer stops halfway, the state from before the undo is still on the timeline.
    const rec = save(dir, { id: newId(), kind: 'undo', of: s.id, what: title(s).slice(0, 200), mode: o.mode, at: Date.now(), before: cur.id, after: null, open: true, counts: null, paths: [] });
    const attempt = async (w, fn) => { try { if (!await unchanged(path.join(root, w.path), w.now)) { stuck.push({ path: w.path, why: 'changed-now' }); return; } await fn(path.join(root, w.path)); done.push(w); } catch (e) { stuck.push({ path: w.path, why: e.message === 'blocked' ? 'blocked' : 'failed: ' + (e.code || e.message) }); } };
    const deep = (a, b) => b.path.length - a.path.length;
    for (const w of writes.filter(w => w.now && (!w.to || (w.now.t === 'd') !== (w.to.t === 'd'))).sort(deep)) {
      const swap = !!w.to; await attempt(w, async f => { const s = await fsp.lstat(f); if (s.isDirectory()) { try { await fsp.rmdir(f); } catch (e) { if (e.code === 'ENOTEMPTY' && !swap) return; throw e; } } else await fsp.unlink(f); });
      if (swap) { if (done.at(-1) === w) { done.pop(); w.now = null; } else w.to = null; }
    }
    for (const w of writes.filter(w => w.to?.t === 'd').sort((a, b) => a.path.length - b.path.length)) await attempt({ ...w, now: w.now }, async f => { await safeParent(root, w.path); await fsp.mkdir(f, { recursive: true }); await fsp.chmod(f, w.to.m); });
    for (const w of writes.filter(w => w.to && w.to.t !== 'd')) await attempt(w, async f => {
      await safeParent(root, w.path); const t = `${f}.undoall-${randomBytes(4).toString('hex')}`;
      try { if (w.to.t === 'l') await fsp.symlink(w.to.to, t); else await writeOut(w.to, t); await fsp.rename(t, f); } finally { await fsp.rm(t, { force: true }); }
    });
    const snap = await snapshot(root, dir); rec.paths = done.filter(w => w.to?.t !== 'd' && (w.to || w.now?.t !== 'd')).map(w => w.path); close(dir, rec, snap, cur.map); remember(dir, snap.id);
    const src = readJson(stepFile(dir, s.id)); if (src && !o.paths && o.mode !== 'back' && !stuck.length) { src.undoneBy = rec.id; save(dir, src); }
    if (s.kind === 'undo' && !stuck.length) { const orig = readJson(stepFile(dir, s.of)); if (orig?.undoneBy === s.id) { delete orig.undoneBy; save(dir, orig); } }
    if (!rec.touched) fs.rmSync(stepFile(dir, rec.id), { force: true });
    return { id: rec.touched ? rec.id : null, done: done.filter(w => rec.paths.includes(w.path)).map(w => ({ path: w.path, how: w.how })), stuck };
  });
}
export async function fileVersions(root, id, p) { const { changes } = await stepChanges(root, id), c = changes.find(c => c.path === p); if (!c) throw new Error('That file did not change in this step.'); const read = async e => !e ? { none: true } : e.t === 'l' ? { text: '→ ' + e.to } : e.t !== 'f' || e.s > 2e6 ? { big: true, size: e.s } : await getBuffer(e.h).then(b => isText(b) ? { text: b.toString('utf8'), m: e.m } : { binary: true, size: e.s }); return { before: await read(c.before), after: await read(c.after), kind: c.kind }; }
export { Refused, TooSlow, clean, resolveRoot, loadSnapshot, projectDir };
