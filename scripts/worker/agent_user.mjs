// GCP 원격 개발: 사람(PO) 쪽 API — 상태 배지 데이터(S6)와 말풍선 버튼(S5).
// 허용목록에 없는 사람에게는 아무것도 보여 주지 않는다.
import { AGENT_ACTIONS, parseJson } from './agent_meta.mjs';

const ONLINE_MS = 90 * 1000;

export function createAgentUser(d, lookup) {
  async function hosts(db) {
    const rows = await db.prepare("SELECT key, value FROM luno_bot_config WHERE key LIKE 'agenthealth:%'").all().catch(() => null);
    return ((rows && rows.results) || []).map((r) => {
      const v = parseJson(r.value, {}) || {};
      const id = String(r.key).slice('agenthealth:'.length);
      const u = d.usersById.get(id);
      const online = Number(v.at) > 0 && Date.now() - Number(v.at) <= ONLINE_MS;
      return { id, display_name: (u && u.display_name) || '', online, last_seen_at: v.at ? new Date(v.at).toISOString() : null,
        version: v.version || '', queue: online ? v.queue || 0 : 0, health: v.health || {}, projects: online ? v.projects || {} : {} };
    });
  }

  // GET agent/status
  async function status(me) {
    const db = d.db();
    if (!db || !(await d.botAllowListed('user', me.id))) return d.json({ enabled: false, hosts: [], projects: [] });
    const hostList = await hosts(db);
    const live = Object.assign({}, ...hostList.map((h) => h.projects));
    const projects = (await lookup.projectEntries(true)).filter((e) => e.status !== 'archived').map((e) => ({
      slug: e.slug, bot_id: e.bot_id, handle: e.handle, display_name: e.display_name,
      status: live[e.slug] || e.status, workspace_path: e.workspace_path, git_repo: e.git_repo, host_id: e.host_id,
    }));
    return d.json({ enabled: d.llmEnabled(), hosts: hostList, projects });
  }

  // POST conversations/:id/agent-actions { message_id, action }
  async function action(request, me, cid) {
    const b = await d.readJson(request);
    const act = String(b.action || '');
    if (!AGENT_ACTIONS.includes(act)) return d.bad('unknown action', 400);
    await d.hydrateConversation(cid);
    const conv = d.conversations.get(cid);
    if (!conv || !conv.members.includes(me.id)) return d.json({ error: 'room not found' }, 404);
    const msg = (d.messages.get(cid) || []).find((x) => x.id === b.message_id);
    const agent = msg && msg.metadata && msg.metadata.agent;
    if (!msg || !agent || !(await lookup.isProjectBot(msg.sender_id))) return d.json({ error: 'not an agent message' }, 404);
    if (!(agent.actions || []).includes(act)) return d.json({ error: 'action not offered on this message' }, 409);
    if (!(await d.botMayAct(cid, me.id))) return d.json({ error: 'forbidden' }, 403);
    const jobId = await d.enqueueBotJob({ botId: msg.sender_id, roomId: cid, kind: 'control',
      payload: { action: act, task_id: agent.task_id || '', message_id: msg.id, author_id: me.id, created_at: new Date().toISOString() } });
    return d.json({ queued: !!jobId, job_id: jobId, action: act }, 202);
  }

  return { status, action };
}
