// Called by the agent before each request and after each answer. It must never stop the agent: every error ends quietly with exit 0.
import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HOME, readJson, writeJson, Refused } from './store.mjs';
import { TooSlow, begin, finish, noteProblem } from './steps.mjs';

const later = (cwd, ...args) => spawn(process.execPath, [fileURLToPath(new URL('../bin/undoall.mjs', import.meta.url)), ...args], { cwd, detached: true, stdio: 'ignore' }).unref();

const short = l => l.length > 12 ? l.slice(0, 12).join(', ') + ` and ${l.length - 12} more` : l.join(', ');
export async function hook(agent, raw) {
  let d; try { d = JSON.parse(raw); } catch { return ''; }
  const event = d.hook_event_name, cwd = (agent === 'claude' && process.env.CLAUDE_PROJECT_DIR) || d.cwd || process.cwd(), session = `${agent}-${d.session_id || 'unknown'}`;
  try {
    if (event === 'SessionStart') later(cwd, 'warm');
    if (event === 'UserPromptSubmit') {
      const { undone } = await begin({ cwd, session, agent, prompt: typeof d.prompt === 'string' ? d.prompt : '' });
      return undone.length ? `Note from Undoall: since your last answer the user undid some file changes. These files no longer look the way you left them, so read them again before editing: ${short(undone)}` : '';
    }
    if (event === 'Stop' || event === 'Interrupt') await finish({ session });
    if (event === 'SessionEnd') await finish({ session, final: true });
    if (event === 'Stop' && Date.now() - (readJson(path.join(HOME(), 'cleaned.json'))?.at || 0) > 864e5) later(HOME(), 'clean', '--quiet');
  } catch (e) {
    if (e instanceof TooSlow) later(cwd, 'warm');
    noteProblem(cwd, e.message); if (event !== 'UserPromptSubmit') return '';
    const f = path.join(HOME(), 'sessions', 'warned-' + session.replace(/[^\w-]/g, '_')); if (fs.existsSync(f)) return '';
    try { fs.writeFileSync(f, ''); } catch { } return JSON.stringify({ systemMessage: `Undoall is not protecting this request. ${e instanceof Refused ? e.message : 'The snapshot failed: ' + e.message}` });
  }
  return '';
}
