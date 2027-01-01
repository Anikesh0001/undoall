// The sentences shared by the command line and the app.
export const WHY = { 'edited-later': 'The same lines were edited again later.', 'not-saved': 'The old version was too large or could not be read, so it was never saved.', 'no-backup': 'The current version can’t be saved first.', 'changed-now': 'It was being changed at that moment.', blocked: 'Its folder is now a link or a file.' };
export const why = w => WHY[w] || 'It could not be written (' + String(w).replace('failed: ', '') + ').';
export const NAMES = { claude: 'Claude Code', codex: 'Codex' };
export const agentName = a => NAMES[a] || a || 'An agent';
export function title(s) {
  if (s.kind === 'between') return 'Edited between requests';
  if (s.kind === 'undo') return (s.mode === 'back' ? 'You went back to before' : 'You undid') + (s.what ? ': ' + s.what : ' a step');
  if (s.kind === 'watch') return 'Files changed';
  const p = (s.prompt || '').trim(); if (/^<(task-notification|system-reminder|local-command)/.test(p)) return 'The agent carried on by itself'; const lines = p.replace(/<([a-z_-]+)>[\s\S]*?<\/\1>/g, ' ').split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean); return (lines[0]?.length < 12 ? lines.join(' ') : lines[0]) || 'A request without text';
}
export function summary(c) { if (!c) return 'still working'; const l = [['changed', c.changed], ['added', c.added], ['deleted', c.deleted]].filter(x => x[1]).map(([w, n]) => `${n} ${w}`); return l.join(', ') || 'no files changed'; }
export const ago = t => { const s = (Date.now() - t) / 1000; return s < 60 ? 'just now' : s < 3600 ? `${s / 60 | 0} min ago` : s < 86400 ? `${s / 3600 | 0} h ago` : s < 172800 ? 'yesterday' : `${s / 86400 | 0} days ago`; };
