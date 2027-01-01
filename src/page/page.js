const $ = s => document.querySelector(s), h = (tag, p = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(p)) if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'class') e.className = v; else if (v !== undefined && v !== false && v !== null) e.setAttribute(k, v === true ? '' : v); e.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false)); return e; };
const put = (e, ...kids) => e.replaceChildren(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
const hash = new URLSearchParams(location.hash.slice(1)); if (hash.get('t')) sessionStorage.t = hash.get('t'); if (hash.get('p')) sessionStorage.p = hash.get('p'); history.replaceState(null, '', location.pathname);
let project = sessionStorage.p || '', steps = [], current = null, agents = [], projects = [], seen = '', dead = false;
async function call(name, q = {}, post) { const r = await fetch('/api/' + name + (post ? '' : '?' + new URLSearchParams(q)), { method: post ? 'POST' : 'GET', headers: { 'x-undoall': sessionStorage.t || '' }, body: post ? JSON.stringify(q) : undefined }); const d = await r.json(); if (!r.ok) throw Object.assign(new Error(d.error), { code: r.status }); return d; }
const n = (k, one, many = one + 's') => `${k} ${k === 1 ? one : many}`;
const sum = c => c ? [[c.changed, 'changed'], [c.added, 'added'], [c.deleted, 'deleted']].filter(x => x[0]).map(x => x.join(' ')).join(', ') || 'folders only' : 'working now';
const time = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const day = t => { const d = new Date(t), x = new Date(); if (d.toDateString() === x.toDateString()) return 'Today'; x.setDate(x.getDate() - 1); return d.toDateString() === x.toDateString() ? 'Yesterday' : d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }); };
const mainLabel = s => s.kind === 'undo' ? 'Undo this undo' : 'Undo this step';

function drawHead() {
  const sel = $('#project'), sig = JSON.stringify(projects.map(p => [p.id, p.gone])); if (sel.dataset.sig !== sig) { sel.dataset.sig = sig; sel.replaceChildren(...projects.map(p => h('option', { value: p.id, title: p.root }, p.name + (projects.filter(x => x.name === p.name).length > 1 ? ' (' + p.root.split('/').slice(-3, -1).join('/') + ')' : '') + (p.gone ? ' (moved or deleted)' : '')))); } sel.value = project; sel.closest('label').hidden = !projects.length;
  $('#agents').replaceChildren(...agents.filter(a => a.installed).map(a => a.on ? h('span', { class: 'on' }, a.name + ' connected') : h('button', { class: 'btn small', onclick: () => connect(a) }, 'Connect ' + a.name)));
}
async function connect(a) { try { const r = await call('connect', { agent: a.key }, true); agents = r.agents; drawHead(); const x = r.result[0]; if (!x) return; toast(x.ok ? (a.key === 'codex' ? 'Connected. In Codex, type /hooks and trust the Undoall hooks.' : `Connected. Restart ${a.name} if it is open.`) : x.error, null, 12000); if (!steps.length) drawEmpty(); } catch (e) { toast(e.message); } }

function drawSteps() {
  let last = ''; const out = []; steps.forEach((s, i) => {
    const d = day(s.at); if (d !== last) { out.push(h('li', { class: 'day' }, last = d)); }
    const c = ['step', { between: 'hand', watch: '', undo: 'undo' }[s.kind] || '', s.undoneBy && 'gone', s.open && 'open', i === 0 && 'first', i === steps.length - 1 && 'last'].filter(Boolean).join(' ');
    out.push(h('li', { class: c, 'data-id': s.id }, h('button', { 'aria-current': current?.step.id === s.id ? 'true' : undefined, onclick: () => show(s.id, true) }, h('b', {}, s.title), h('small', {}, [time(s.at), s.agent, sum(s.open ? null : s.counts), s.undoneBy && 'undone'].filter(Boolean).join(' · ')))));
  }); const f = document.activeElement?.closest?.('.step')?.dataset.id; $('#steps').replaceChildren(...out); if (f) document.querySelector(`.step[data-id="${f}"] button`)?.focus();
}
function dim(id) { const i = steps.findIndex(s => s.id === id); $('#timeline').classList.toggle('back', !!id); document.querySelectorAll('.step').forEach(e => e.classList.toggle('after', !!id && steps.findIndex(s => s.id === e.dataset.id) <= i)); }
function drawEmpty() {
  const on = agents.some(a => a.on), any = agents.some(a => a.installed);
  put($('#detail'), h('div', { class: 'empty' }, h('h2', {}, on ? 'Ready. Ask your agent for something.' : any ? 'Connect your agent to start' : 'No agent found on this computer'), h('p', {}, on ? 'Each request will show up here with the files it changed. If the agent was already open, restart it first.' : any ? 'Undoall saves your folder before each request, so you can take any of them back.' : 'Claude Code and Codex connect on their own. For any other agent, start it like this inside your project:'), !any && h('p', {}, h('code', {}, 'undoall run -- your-agent')), h('div', { class: 'row' }, agents.filter(a => a.installed && !a.on).map(a => h('button', { class: 'btn main', onclick: () => connect(a) }, 'Connect ' + a.name))))); $('#main').classList.toggle('open', !steps.length);
}
async function show(id, user) {
  let d; try { d = await call('step', { project, id }); } catch (e) { return toast(e.message); } current = d; if (user) $('#main').classList.add('open');
  document.querySelectorAll('.step button').forEach(b => b.toggleAttribute('aria-current', false)); document.querySelector(`.step[data-id="${id}"] button`)?.setAttribute('aria-current', 'true');
  const s = d.step, long = s.prompt && (s.prompt.length > 160 || s.prompt.trim().includes('\n')), act = d.files.length > 0;
  const back = h('button', { class: 'btn', onclick: () => ask(s, 'back'), onmouseenter: () => dim(id), onmouseleave: () => dim(), onfocus: () => dim(id), onblur: () => dim() }, 'Go back to before this');
  put($('#detail'), h('button', { class: 'btn small to-list', onclick: () => $('#main').classList.remove('open') }, 'All steps'),
    h('h2', {}, s.title.length > 160 ? s.title.slice(0, 157) + '…' : s.title), h('p', { class: 'meta' }, [s.agent, `${day(s.at)}, ${time(s.at)}`, n(d.files.length, 'file')].filter(Boolean).join(' · ')),
    long && h('details', { class: 'more' }, h('summary', {}, 'Full request'), h('div', { class: 'full' }, s.prompt)),
    s.open && h('p', { class: 'note' }, 'The agent is still working on this. Wait for it to finish before you undo.'), s.overlap && h('p', { class: 'note' }, 'Another agent was working in this folder at the same time, so some of these changes may be its work.'), s.undoneBy && h('p', { class: 'note' }, 'You undid this step. To get it back, undo the undo above it.'),
    act && h('div', { class: 'row' }, !s.undoneBy && h('button', { class: 'btn main', disabled: s.open, onclick: () => ask(s, 'step') }, mainLabel(s)), steps[0]?.id !== id && back),
    h('ul', { class: 'files' }, d.files.slice(0, 500).map(f => fileRow(s, f))), d.files.length > 500 && h('p', { class: 'meta' }, `and ${d.files.length - 500} more files`));
  if (!act) $('#detail .files').replaceWith(h('p', { class: 'meta' }, s.open ? 'No files have changed yet.' : 'Only empty folders changed.')); if (user) { $('#detail').scrollTop = 0; if (innerWidth <= 760) scrollTo(0, 0); }
}
function fileRow(s, f) {
  const li = h('li'), b = h('button', { class: 'show', 'aria-expanded': 'false', onclick: async () => {
    const open = li.querySelector('.diff'); if (open) { open.remove(); b.setAttribute('aria-expanded', 'false'); return; } b.setAttribute('aria-expanded', 'true'); const box = h('div', { class: 'diff', tabindex: '0' }, h('p', {}, 'Loading')); li.append(box); try { const d = await call('file', { project, id: s.id, path: f.path }); box.replaceChildren(diff(d)); } catch (e) { box.replaceChildren(h('p', {}, e.message)); } } }, h('span', { class: 'tag ' + f.kind }, f.kind), h('span', { class: 'path' }, f.path));
  const word = s.kind === 'undo' ? 'Undo for this file' : { changed: 'Restore this file', added: 'Remove this file', deleted: 'Bring this file back' }[f.kind];
  li.append(h('div', { class: 'f' }, b, f.saved ? h('button', { class: 'btn small', disabled: s.open, 'aria-label': `${word}: ${f.path}`, onclick: () => act(s, { mode: 'step', paths: [f.path] }) }, word) : h('span', { class: 'meta' }, 'not saved'))); return li;
}
function diff(d) {
  if (d.note) return h('p', {}, d.note); if (!d.hunks.length) return h('p', {}, d.modeOnly ? 'Only the file’s permissions changed.' : 'The file is empty.');
  const body = h('tbody'); d.hunks.forEach((k, i) => { if (i) body.append(h('tr', { class: 'gap' }, h('td', { colspan: 4 }))); for (const [t, a, b, x] of k) body.append(h('tr', { class: t === '+' ? 'add' : t === '-' ? 'del' : '' }, h('td', { class: 'n' }, a ?? ''), h('td', { class: 'n' }, b ?? ''), h('td', {}, t), h('td', {}, x))); });
  const box = document.createDocumentFragment(); box.append(h('table', {}, body)); if (d.cut) box.append(h('p', {}, 'The rest of this change is too long to show.')); return box;
}
async function ask(s, mode) {
  let p; try { p = await call('preview', { project, id: s.id, mode }, true); } catch (e) { return toast(e.message); }
  const dlg = $('#ask'), force = $('#ask-force'), can = p.stuck.filter(x => x.why === 'edited-later'), later = steps.findIndex(x => x.id === s.id);
  if (!p.writes.length && !p.stuck.length) return toast('Nothing to do. These files already look like that.');
  $('#ask-title').textContent = mode === 'back' ? 'Go back to before this step?' : s.kind === 'undo' ? 'Undo this undo?' : 'Undo this step?';
  $('#ask-note').textContent = (mode === 'back' ? `The whole folder returns to how it was at ${time(s.at)}. ${later ? `This also takes back the ${n(later, 'newer step')}. ` : ''}` : p.writes.some(w => w.how === 'merge') ? 'Your later edits in the same files stay. ' : '') + 'You can reverse it afterwards.';
  const W = { remove: 'will be removed', restore: 'will be restored', 'bring back': 'will come back', merge: 'only this change is taken out' }; const row = (x, t) => h('li', {}, h('b', { class: 'path' }, x), h('span', {}, t));
  $('#ask-writes').replaceChildren(...p.writes.slice(0, 200).map(w => row(w.path, W[w.how])), ...(p.writes.length > 200 ? [h('li', {}, `and ${p.writes.length - 200} more`)] : []));
  $('#ask-stuck-box').hidden = !p.stuck.length; $('#ask-stuck-title').textContent = `${n(p.stuck.length, 'file')} will be left alone`; $('#ask-stuck').replaceChildren(...p.stuck.slice(0, 200).map(x => row(x.path, x.text))); $('#ask-force-row').hidden = !can.length; force.checked = false;
  const yes = $('#ask-yes'), set = () => { const k = p.writes.length + (force.checked ? can.length : 0); yes.textContent = (mode === 'back' ? 'Go back' : 'Undo') + (k ? ` (${n(k, 'file')})` : ''); yes.disabled = !k; }; force.onchange = set; set();
  dlg.returnValue = ''; dlg.onclose = () => { dim(); if (dlg.returnValue === 'yes') act(s, { mode, force: force.checked }); }; dlg.showModal(); (yes.disabled ? force : yes).focus();
}
let busy = false;
async function act(s, o) {
  if (busy) return; busy = true; try {
    const r = await call('undo', { project, id: s.id, ...o }, true); await refresh(true); if (current) await show(current.step.id);
    const first = r.stuck[0], left = first ? ` ${n(r.stuck.length, 'file')} left alone: ${first.text}` : '';
    toast(r.done.length ? `${r.done.length === 1 ? 'Done: ' + r.done[0].path.split('/').pop() + '.' : 'Done: ' + n(r.done.length, 'file') + '.'}${left}` : first ? `${first.path.split('/').pop()}: ${first.text}` : 'Nothing to do. It already looks like that.', r.id && ['Reverse this', () => act({ id: r.id }, { mode: 'step' })], 12000);
  } catch (e) { toast(e.message, null, 9000); } finally { busy = false; }
}
let timer; function toast(t, button, ms = 6000) { const e = $('#toast'); e.replaceChildren(h('span', {}, t), ...(button ? [h('button', { onclick: () => { e.hidden = true; button[1](); } }, button[0])] : [])); e.hidden = false; clearTimeout(timer); timer = setTimeout(() => e.hidden = true, ms); }

async function refresh(force) {
  const d = await call('projects'); projects = d.projects; agents = d.agents; if (!projects.some(p => p.id === project)) project = projects[0]?.id || ''; drawHead(); const was = steps;
  const r = project ? await call('steps', { project }) : { steps: [] }; steps = r.steps; const pr = $('#problem'); pr.hidden = !r.problem; if (r.problem) pr.textContent = 'The last request here was not protected. ' + r.problem.message;
  const sig = project + JSON.stringify(steps); if (sig === seen && !force) return; seen = sig; drawSteps(); if (!steps.length) { current = null; return drawEmpty(); }
  if (!current || !steps.some(s => s.id === current.step.id)) await show(steps[0].id); else { const a = steps.find(s => s.id === current.step.id), b = was.find(s => s.id === a.id); if (JSON.stringify(a) !== JSON.stringify(b)) await show(a.id); }
}
$('#project').onchange = e => { project = sessionStorage.p = e.target.value; current = null; $('#main').classList.remove('open'); refresh(true).catch(fail); };
function fail(e) { if (e.code === 401 || e instanceof TypeError) { dead = true; $('#steps').replaceChildren(); put($('#detail'), h('div', { class: 'empty' }, h('h2', {}, 'This page has closed'), h('p', {}, 'Undoall stops by itself when nobody uses it. Your snapshots are safe. To open it again, run ', h('code', {}, 'undoall'), ' in your terminal.'))); $('#main').classList.add('open'); } else toast(e.message); }
async function loop() { if (!document.hidden && !busy) try { await refresh(); } catch (e) { fail(e); } if (!dead) setTimeout(loop, 2500); } loop();
