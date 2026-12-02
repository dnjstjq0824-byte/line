// 서버가 준 작업 1건 → 러너가 할 일 1개. 누가 응답할지는 이미 서버가 정했다(사람 글, 멘션/1:1).
// 여기서는 무엇을 할지만 정한다: 제어(stop/status/sync/diff) 또는 작업(engine + 지시문).
import { controlIntent, stripLeadingMentions } from './intent.mjs';

const ENGINES = ['auto', 'claude', 'gemini', 'codex', 'muse'];

// job: { id, bot_id, room_id, kind, payload }; project: registry entry for job.bot_id.
// Returns one of:
//   { type: 'ignore', reason }
//   { type: 'control', action, taskId, messageId }
//   { type: 'task', engine, prompt, roomKind, messageId, authorId }
export function routeJob(job, { staleMinutes = 30, now = Date.now() } = {}) {
  const p = job.payload || {};
  if (job.kind === 'control') {
    return { type: 'control', action: String(p.action || ''), taskId: String(p.task_id || ''), messageId: String(p.message_id || '') };
  }
  if (job.kind !== 'command' && job.kind !== 'mention') return { type: 'ignore', reason: `kind ${job.kind}` };
  const created = Date.parse(p.created_at || '');
  if (Number.isFinite(created) && now - created > staleMinutes * 60000) return { type: 'ignore', reason: 'stale', notify: true };
  const text = stripLeadingMentions(p.body);
  if (!text) return { type: 'ignore', reason: 'empty' };
  const action = controlIntent(text);
  if (action) return { type: 'control', action, taskId: '', messageId: String(p.message_id || '') };
  // Old slash habits keep working: "/dev 고쳐줘" is the same as "고쳐줘".
  const prompt = text.replace(/^\/(dev|개발|ask|질문|mkt|마케팅)!?\s+/i, '');
  return {
    type: 'task',
    engine: ENGINES.includes(p.engine) ? p.engine : 'auto',
    prompt,
    readOnly: /^\/(ask|질문)\s/i.test(text),
    roomKind: p.room_kind === 'group' ? 'group' : 'direct',
    messageId: String(p.message_id || ''),
    authorId: String(p.author_id || ''),
  };
}
