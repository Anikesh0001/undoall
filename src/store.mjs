// Snapshots. Every file is kept once, by the hash of its contents, in ~/.undoall/objects.
// A snapshot lists paths and hashes. It is cut into parts by folder, so a step only adds the parts that changed.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { createHash, randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';

const deflate = promisify(zlib.deflateRaw), inflate = promisify(zlib.inflateRaw), exec = promisify(execFile);
export const HOME = () => process.env.UNDOALL_HOME || path.join(os.homedir(), '.undoall');
const BIG = process.platform === 'darwin' ? 1024 * 1024 : 16 * 1024 * 1024; // larger files are cloned, which takes no extra space
const MAX_COPY = 64 * 1024 * 1024;  // where cloning is impossible, larger files are not saved
export const LIMITS = { files: 150_000, ms: 25_000 };
const ROOM = 1e9; // stop saving when the disk has less than this left

// Folders that tools can rebuild, or that are not the project's own work.
const SKIP = new Set(['.git', '.hg', '.svn', 'node_modules', 'bower_components', '__pycache__', '.venv', '.tox', '.mypy_cache', '.pytest_cache', '.ruff_cache',
  '.next', '.nuxt', '.svelte-kit', '.turbo', '.parcel-cache', '.cache', '.gradle', '.terraform', 'Pods', 'DerivedData', '.wrangler', '.undoall']);
const SKIP_FILES = new Set(['.DS_Store', 'Thumbs.db']);

export class Refused extends Error {}
export class TooSlow extends Refused {}
export const sha = b => createHash('sha256').update(b).digest('base64url');
const objPath = h => path.join(HOME(), 'objects', h.slice(0, 2), h.slice(2));
const exists = p => fsp.access(p).then(() => true, () => false);

export function projectDir(root) { return path.join(HOME(), 'projects', createHash('sha256').update(root).digest('hex').slice(0, 20)); }
export function resolveRoot(dir) {
  const root = fs.realpathSync(path.resolve(dir)), home = fs.realpathSync(os.homedir());
  if (root === home || home.startsWith(root === '/' ? '/' : root + '/')) throw new Refused(`${root} is too wide to protect. Start your agent inside a project folder.`);
  const store = path.resolve(HOME()); if (root === store || root.startsWith(store + '/')) throw new Refused('This is where Undoall keeps its own snapshots.');
  return root;
}
export function ensureHome() { for (const d of ['', 'objects', 'projects', 'sessions']) fs.mkdirSync(path.join(HOME(), d), { recursive: true, mode: 0o700 }); }
export function writeJson(file, data) { const t = `${file}.${randomBytes(5).toString('hex')}.tmp`; fs.writeFileSync(t, JSON.stringify(data), { mode: 0o600 }); fs.renameSync(t, file); }
export function readJson(file, or = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return or; } }

// ---------- locks: one writer per project, and the cleaner waits for everybody
const sleep = ms => new Promise(r => setTimeout(r, ms));
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
// A lock is dead when its process is gone, or when it is far older than any task can be (process numbers are used again after a restart).
const dead = (file, who) => { try { return !alive(parseInt(who)) || Date.now() - fs.statSync(file).mtimeMs > 15 * 60_000; } catch { return false; } };
async function take(file, wait) {
  for (const end = Date.now() + wait; ;) {
    const mine = `${process.pid}:${randomBytes(6).toString('hex')}`, t = `${file}.${mine.replace(':', '-')}`;
    fs.writeFileSync(t, mine, { mode: 0o600 });
    try { fs.linkSync(t, file); return () => { try { if (fs.readFileSync(file, 'utf8') === mine) fs.unlinkSync(file); } catch { } }; }
    catch (e) { if (e.code !== 'EEXIST') throw e; }
    finally { fs.rmSync(t, { force: true }); }
    let who = ''; try { who = fs.readFileSync(file, 'utf8'); } catch { continue; }
    if (who && dead(file, who)) { const old = `${file}.dead-${process.pid}`; try { fs.renameSync(file, old); if (fs.readFileSync(old, 'utf8') !== who) fs.linkSync(old, file); } catch { } fs.rmSync(old, { force: true }); continue; }
    if (Date.now() > end) throw new Error('Another Undoall task is busy with this folder. Try again in a moment.');
    await sleep(25);
  }
}
export async function withProject(root, fn, wait = 30_000) {
  ensureHome(); const dir = projectDir(root); fs.mkdirSync(path.join(dir, 'steps'), { recursive: true, mode: 0o700 });
  const gc = path.join(HOME(), 'gc.lock');
  for (const end = Date.now() + wait; ;) {
    const free = await take(path.join(dir, 'lock'), wait);
    let who = ''; try { who = fs.readFileSync(gc, 'utf8'); } catch { }
    if (who && !dead(gc, who)) { free(); if (Date.now() > end) throw new Error('Undoall is cleaning up old snapshots. Try again in a moment.'); await sleep(50); continue; }
    try { if (!fs.existsSync(path.join(dir, 'project.json'))) writeJson(path.join(dir, 'project.json'), { root }); return await fn(dir); } finally { free(); }
  }
}

// ---------- objects
async function place(h, write) {
  const p = objPath(h); if (await exists(p)) return;
  await fsp.mkdir(path.dirname(p), { recursive: true, mode: 0o700 });
  const t = `${p}.${randomBytes(5).toString('hex')}.tmp`;
  try { await write(t); await fsp.chmod(t, 0o600); await fsp.rename(t, p); } finally { await fsp.rm(t, { force: true }); }
}
export async function putBuffer(buf) { // first byte: 0 as it is, 1 compressed
  const h = sha(buf); if (await exists(objPath(h))) return h;
  const z = buf.length > 120 ? await deflate(buf, { level: 1 }) : buf, small = z.length < buf.length * .9;
  await place(h, t => fsp.writeFile(t, Buffer.concat([Buffer.from([small ? 1 : 0]), small ? z : buf]))); return h;
}
export async function getBuffer(h) {
  if (isClone(h)) return fsp.readFile(objPath(h));
  const raw = await fsp.readFile(objPath(h)), body = raw.subarray(1), b = raw[0] ? await inflate(body) : body;
  if (sha(b) !== h) throw new Error('A saved copy is damaged.'); return b;
}
const clone = async (a, b) => { if (process.platform === 'darwin') await exec('/bin/cp', ['-c', a, b]); else await fsp.copyFile(a, b, fs.constants.COPYFILE_FICLONE_FORCE); };
const shaFile = async p => { const h = createHash('sha256'); for await (const c of fs.createReadStream(p, { highWaterMark: 1 << 20 })) h.update(c); return h.digest('base64url'); };
export const isClone = h => h.startsWith('big-');
/** Checks that a saved file can really be read back. Called for everything before the first write. */
export async function verify(e) { if (isClone(e.h)) { if ('big-' + await shaFile(objPath(e.h)) !== e.h) throw new Error('A saved copy is damaged.'); } else await getBuffer(e.h); }
export async function writeOut(e, dest) { if (isClone(e.h)) await clone(objPath(e.h), dest); else await fsp.writeFile(dest, await getBuffer(e.h), { flag: 'wx' }); await fsp.chmod(dest, e.m); }

// ---------- reading a folder
export const sigOf = s => `${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}:${s.mode}`;
/** Saves one file. Entry types: f file, l link, d folder, x seen but not saved. */
export async function readEntry(full, s) {
  if (s.isSymbolicLink()) return { t: 'l', to: await fsp.readlink(full) };
  const m = Number(s.mode & 0o777n), size = Number(s.size);
  if (!s.isFile()) return { t: 'x', why: 'special', s: 0 };
  const unsaved = why => ({ t: 'x', why, s: size, g: sigOf(s) });
  try {
    if (size > BIG) {
      const t = path.join(HOME(), 'objects', `new-${randomBytes(6).toString('hex')}`);
      try { await clone(full, t); const h = 'big-' + await shaFile(t), z = await fsp.stat(t); await place(h, async p => fsp.rename(t, p)); return { t: 'f', h, m, s: z.size }; }
      catch { if (size > MAX_COPY) return unsaved('too big'); } finally { await fsp.rm(t, { force: true }); }
    }
    for (let i = 0; i < 3; i++) {
      const fh = await fsp.open(full, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
      try { const a = await fh.stat({ bigint: true }), b = await fh.readFile(), z = await fh.stat({ bigint: true }); if (sigOf(a) === sigOf(z)) return { t: 'f', h: await putBuffer(b), m: Number(z.mode & 0o777n), s: b.length }; } finally { await fh.close(); }
    }
    return unsaved('changing');
  } catch (e) { if (e.code === 'ENOENT') return null; return unsaved('not readable'); }
}

function ignoreRules(root) {
  let lines = []; try { lines = fs.readFileSync(path.join(root, '.undoallignore'), 'utf8').split(/\r?\n/).map(l => l.trim().replace(/^\.?\//, '').replace(/\/$/, '')).filter(l => l && !l.startsWith('#')); } catch { }
  const set = new Set(lines); return (rel, name) => set.has(rel) || set.has(name);
}
async function skipDir(full, name, siblings) {
  if (SKIP.has(name)) return true;
  if (name === 'target' && siblings.has('Cargo.toml')) return true;
  return (name === 'venv' || name === 'env') && await exists(path.join(full, 'pyvenv.cfg'));
}

/** Snapshot the folder. Call while holding the project lock. Returns { id, map }. */
export async function snapshot(root, dir, limits = LIMITS) {
  const t0 = Date.now(), cacheFile = path.join(dir, 'cache.json'), old = readJson(cacheFile, {}), next = {}, map = Object.create(null), ignored = ignoreRules(root), jobs = [];
  let count = 0, stopped = null;
  const check = () => { if (stopped) throw stopped; if (count > limits.files) throw stopped = new Refused(`This folder has more than ${limits.files.toLocaleString('en')} files. Add folders to skip in .undoallignore.`); if (Date.now() - t0 > limits.ms) throw stopped = new TooSlow('This folder is large, and its first snapshot is still being made in the background. Requests are protected once it is done. Folders you do not need can go in .undoallignore.'); };
  try { const d = await fsp.statfs(HOME()); if (d.bavail * d.bsize < ROOM) throw new Refused('Your disk is almost full, so Undoall has stopped saving.'); } catch (e) { if (e instanceof Refused) throw e; }
  async function walk(rel) {
    check(); let list; try { list = await fsp.readdir(path.join(root, rel), { withFileTypes: true }); } catch (e) { if (!rel) throw e; if (e.code !== 'ENOENT') map[rel] = { t: 'x', why: 'not readable', s: 0 }; return; }
    const names = new Set(list.map(e => e.name)), subs = [];
    for (const e of list) {
      const r = rel ? `${rel}/${e.name}` : e.name, full = path.join(root, r); if (ignored(r, e.name)) continue;
      if (e.isDirectory()) { if (await skipDir(full, e.name, names)) continue; subs.push([r, full]); }
      else if (!SKIP_FILES.has(e.name)) { count++; jobs.push([r, full]); }
    }
    for (const [r, full] of subs) { try { map[r] = { t: 'd', m: Number((await fsp.lstat(full)).mode) & 0o777 }; } catch { continue; } await walk(r); }
  }
  await walk('');
  let k = 0; const save = () => writeJson(cacheFile, next);
  try {
    const done = await Promise.allSettled(Array.from({ length: 24 }, async () => { while (k < jobs.length) {
      check(); const [r, full] = jobs[k++]; let s; try { s = await fsp.lstat(full, { bigint: true }); } catch { continue; }
      const g = sigOf(s), hit = Object.hasOwn(old, r) ? old[r] : null; let e = hit && hit[0] === g ? hit[1] : await readEntry(full, s); if (!e) continue;
      map[r] = e;
      // A file changed in the last moments could change again without its clock moving, so it is read again next time.
      if (e.t !== 'x' && Date.now() - Number(s.ctimeNs / 1_000_000n) > 100) next[r] = [g, e];
    } }));
    const bad = done.find(d => d.status === 'rejected'); if (bad) throw bad.reason;
  } catch (e) { for (const r in old) next[r] ??= old[r]; save(); throw e; }
  save();
  const names = Object.keys(map).sort(); let n = 1; while (n < 256 && n * 300 < names.length) n *= 2;
  const parts = Array.from({ length: n }, () => []); for (const p of names) parts[createHash('md5').update(path.posix.dirname(p)).digest()[0] % n].push([p, map[p]]);
  const ids = await Promise.all(parts.map(x => putBuffer(Buffer.from(JSON.stringify(x))))); return { id: await putBuffer(Buffer.from(JSON.stringify(ids))), map };
}
const partsOf = async id => JSON.parse((await getBuffer(id)).toString()), loadPart = partsOf;
export async function loadSnapshot(id) { const map = Object.create(null); for (const part of await Promise.all((await partsOf(id)).map(loadPart))) for (const [p, e] of part) map[p] = e; return map; }

export const same = (a, b) => a === b || (!!a && !!b && a.t === b.t && (a.t === 'f' ? a.h === b.h && a.m === b.m : a.t === 'l' ? a.to === b.to : a.t === 'd' ? true : a.g === b.g && a.why === b.why));
export function diff(a, b) { const out = []; for (const p of new Set([...Object.keys(a), ...Object.keys(b)])) if (!same(a[p], b[p])) out.push({ path: p, before: a[p] || null, after: b[p] || null, kind: !a[p] ? 'added' : !b[p] ? 'deleted' : 'changed' }); return out.sort((x, y) => x.path < y.path ? -1 : 1); }

// ---------- cleaning up
export async function clean({ days = 30, now = Date.now(), grace = 3600_000 } = {}) {
  ensureHome(); const free = await take(path.join(HOME(), 'gc.lock'), 1000), held = [];
  try {
    const keep = new Set(), base = path.join(HOME(), 'projects'); let steps = 0, bytes = 0;
    for (const d of fs.readdirSync(base)) { if (fs.existsSync(path.join(base, d, 'steps'))) held.push(await take(path.join(base, d, 'lock'), 5000)); }
    const mark = async id => { if (!id || keep.has(id)) return; keep.add(id); for (const part of await partsOf(id)) if (!keep.has(part)) { keep.add(part); for (const [, e] of await loadPart(part)) if (e.h) keep.add(e.h); } };
    for (const d of fs.readdirSync(base)) {
      const sd = path.join(base, d, 'steps'); if (!fs.existsSync(sd)) continue;
      for (const f of fs.readdirSync(sd).filter(f => f.endsWith('.json'))) { const s = readJson(path.join(sd, f)); if (!s) continue; if (now - s.at > days * 864e5) { fs.rmSync(path.join(sd, f)); steps++; } else { await mark(s.before); await mark(s.after); } }
      for (const [, e] of Object.values(readJson(path.join(base, d, 'cache.json'), {}))) if (e.h) keep.add(e.h);
      const last = readJson(path.join(base, d, 'last.json')); if (last) await mark(last.id);
    }
    const od = path.join(HOME(), 'objects');
    for (const a of fs.readdirSync(od)) if (fs.statSync(path.join(od, a)).isFile()) { if (now - fs.statSync(path.join(od, a)).mtimeMs > 864e5) fs.rmSync(path.join(od, a)); } else for (const b of fs.readdirSync(path.join(od, a))) { const p = path.join(od, a, b); if (keep.has(a + b)) continue; const s = fs.statSync(p); if (now - s.mtimeMs < grace) continue; fs.rmSync(p); bytes += s.size; }
    for (const f of fs.readdirSync(path.join(HOME(), 'sessions'))) { const p = path.join(HOME(), 'sessions', f); if (now - fs.statSync(p).mtimeMs > days * 864e5) fs.rmSync(p); }
    writeJson(path.join(HOME(), 'cleaned.json'), { at: now }); return { steps, bytes };
  } finally { held.forEach(f => f()); free(); }
}
