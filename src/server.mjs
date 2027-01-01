// The timeline page. Listens only on this computer, and every request for data needs the secret from the link.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { HOME, ensureHome, projectDir, readJson, resolveRoot, writeJson } from './store.mjs';
import { fileVersions, listProjects, listSteps, preview, stepChanges, undo } from './steps.mjs';
import { connected, remove, setup } from './setup.mjs';
import { agentName, title, why } from './words.mjs';
import { lineDiff } from './diff.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), IDLE = 30 * 60_000, info = () => path.join(HOME(), 'server.json');
const version = readJson(path.join(here, '..', 'package.json')).version;
const TYPES = { '/': ['page.html', 'text/html'], '/page.css': ['page.css', 'text/css'], '/page.js': ['page.js', 'text/javascript'] };
const HEAD = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin', 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" };

const view = s => ({ id: s.id, kind: s.kind, mode: s.mode, title: title(s), prompt: s.kind === 'agent' ? s.prompt : '', agent: s.kind === 'agent' || s.kind === 'watch' ? agentName(s.agent) : '', at: s.at, end: s.end, open: s.open, counts: s.counts, overlap: !!s.overlaps?.length, undoneBy: s.undoneBy });
const api = {
  async projects() { return { version, agents: connected(), projects: listProjects().map(p => ({ ...p, name: path.basename(p.root), gone: !fs.existsSync(p.root) })) }; },
  async steps(root) { return { problem: readJson(path.join(projectDir(root), 'problem.json')), steps: listSteps(root).filter(s => s.open || s.touched).reverse().map(view) }; },
  async step(root, q) { const { step, changes } = await stepChanges(root, q.id); return { step: view(step), files: changes.filter(c => (c.before || c.after).t !== 'd' || (c.before && c.after)).map(c => ({ path: c.path, kind: c.kind, saved: c.before?.t !== 'x' })) }; },
  async file(root, q) { const v = await fileVersions(root, q.id, q.path), b = v.before, a = v.after; if ([a, b].some(x => x.big)) return { note: 'This file is too large to show here.' }; if ([a, b].some(x => x.binary)) return { note: 'This is not a text file, so there is nothing to show.' }; const d = lineDiff(b.text ?? '', a.text ?? ''); let left = 1500; d.hunks = d.hunks.map(h => { const x = h.slice(0, left); left -= x.length; return x; }).filter(h => h.length); return { ...d, cut: left <= 0, modeOnly: !d.hunks.length && b.m !== a.m }; },
  async preview(root, q) { const p = await preview(root, opts(q)); return { ...p, stuck: p.stuck.map(s => ({ ...s, text: why(s.why) })) }; },
  async undo(root, q) { const r = await undo(root, opts(q)); return { ...r, stuck: r.stuck.map(s => ({ ...s, text: why(s.why) })) }; },
  async connect(_, q) { const r = setup(q.agent).map(t => ({ name: t.name, ok: t.ok, error: t.error, key: t.key })); return { result: r, agents: connected() }; },
  async disconnect() { remove(); return { agents: connected() }; } };
const WRITES = new Set(['preview', 'undo', 'connect', 'disconnect']), FREE = new Set(['projects', 'connect', 'disconnect']);
const opts = q => { if (typeof q.id !== 'string' || !/^[a-z0-9]+$/.test(q.id)) throw new Error('Unknown step.'); if (q.paths && !(Array.isArray(q.paths) && q.paths.every(p => typeof p === 'string'))) throw new Error('Unknown file.'); return { id: q.id, mode: q.mode === 'back' ? 'back' : 'step', paths: q.paths || undefined, force: q.force === true }; };

export function makeServer(token, { onUse = () => { } } = {}) {
  const good = t => { const a = Buffer.from(String(t || '')), b = Buffer.from(token); return a.length === b.length && timingSafeEqual(a, b); };
  const server = http.createServer(async (req, res) => {
    const send = (code, data, type = 'application/json') => { res.writeHead(code, { ...HEAD, 'Content-Type': type + '; charset=utf-8' }); res.end(type === 'application/json' ? JSON.stringify(data) : data); };
    try {
      const host = `127.0.0.1:${server.address().port}`; // other names would allow a website to reach this page through its own address
      if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://' + host)) return send(403, { error: 'Not allowed.' });
      const url = new URL(req.url, 'http://' + host), page = TYPES[url.pathname];
      if (page) return req.method === 'GET' ? send(200, fs.readFileSync(path.join(here, 'page', page[0])), page[1]) : send(405, { error: 'Not allowed.' });
      const name = url.pathname.match(/^\/api\/([a-z]+)$/)?.[1]; if (!name || !Object.hasOwn(api, name)) return send(404, { error: 'Not found.' });
      if (!good(req.headers['x-undoall'])) return send(401, { error: 'This page is out of date. Run undoall again to open a new one.' });
      if (req.method !== (WRITES.has(name) ? 'POST' : 'GET')) return send(405, { error: 'Not allowed.' });
      onUse(); let q = Object.fromEntries(url.searchParams);
      if (WRITES.has(name)) { let raw = ''; for await (const c of req) { raw += c; if (raw.length > 4e6) return send(413, { error: 'Too large.' }); } q = JSON.parse(raw || '{}'); }
      let root = null; if (!FREE.has(name)) { root = listProjects().find(p => p.id === q.project)?.root; if (!root) return send(404, { error: 'That folder is no longer saved.' }); if (q.id !== undefined) opts(q); if (['undo', 'preview'].includes(name) && !fs.existsSync(root)) return send(409, { error: 'That folder has been moved or deleted, so there is nowhere to put the files.' }); }
      send(200, await api[name](root, q));
    } catch (e) { send(e instanceof SyntaxError ? 400 : 500, { error: e.message }); }
  });
  return server;
}
export async function serve() {
  ensureHome(); const token = randomBytes(24).toString('base64url'); let used = Date.now(), busy = 0; const server = makeServer(token, { onUse: () => used = Date.now() });
  server.on('request', (_, res) => { busy++; res.on('close', () => busy--); });
  await new Promise((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok); });
  writeJson(info(), { port: server.address().port, token, pid: process.pid, version });
  const end = () => { try { if (readJson(info())?.pid === process.pid) fs.rmSync(info()); } catch { } process.exit(0); };
  setInterval(() => { if ((!busy && Date.now() - used > IDLE) || readJson(info())?.pid !== process.pid) end(); }, 20_000); process.on('SIGTERM', end); process.on('SIGINT', end);
}
const answers = async s => { if (!s) return false; try { const r = await fetch(`http://127.0.0.1:${s.port}/api/projects`, { headers: { 'x-undoall': s.token }, signal: AbortSignal.timeout(4000) }); return r.ok && (await r.json()).version === version; } catch { return false; } };
export async function open({ cwd, launch = true }) {
  ensureHome(); let s = readJson(info());
  if (!await answers(s)) { const old = s?.pid; spawn(process.execPath, [path.join(here, '..', 'bin', 'undoall.mjs'), 'serve'], { detached: true, stdio: 'ignore', cwd: HOME() }).unref(); for (let i = 0; i < 100; i++) { await new Promise(r => setTimeout(r, 50)); s = readJson(info()); if (s && s.pid !== old && await answers(s)) break; s = null; } if (!s) throw new Error('The page did not start. Try again.'); }
  let p = ''; try { const r = resolveRoot(cwd); p = '&p=' + (listProjects().filter(x => r === x.root || r.startsWith(x.root + '/')).sort((a, b) => b.root.length - a.root.length)[0]?.id || ''); } catch { }
  const url = `http://127.0.0.1:${s.port}/#t=${s.token}${p}`;
  if (launch) { const c = spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { stdio: 'ignore', detached: true }); c.on('error', () => process.stdout.write(url + '\n')); c.unref(); process.stdout.write('Opened the timeline in your browser.\n'); } else process.stdout.write(url + '\n');
}
