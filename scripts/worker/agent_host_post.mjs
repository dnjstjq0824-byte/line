// GCP 원격 개발: 호스트가 프로젝트 봇 이름으로 방에 말하고, 단체방 맥락을 읽고, 자기 토큰을 갱신한다.
// 봇 글은 멘션 메타데이터를 절대 갖지 않는다(무한루프 차단, 설계서 2-4).
import { cleanAgentMeta } from './agent_meta.mjs';

const AGENT_POST_MAX = 4000;
const TOKEN_TTL_MS = 30 * 24 * 3600 * 1000;

export function createAgentHostPost(d, lookup) {
  async function managed(host, botId) {
    return (await lookup.managedBots(host.id)).find((e) => e.bot_id === botId) || null;
  }

  // POST agent/host/post { bot_id, conversation_id, body, reply_to?, agent? }
  async function post(request, host) {
    const b = await d.readJson(request);
    const entry = await managed(host, String(b.bot_id || ''));
    if (!entry) return d.json({ error: 'bot not managed by this host' }, 403);
    const cid = String(b.conversation_id || '');
    const conv = await d.loadConversation(cid);
    if (!conv || !conv.members.includes(entry.bot_id)) return d.json({ error: 'bot is not a member of this room' }, 403);
    if (await d.e2eeBlocks(conv)) return d.json({ error: 'this room is end-to-end encrypted', code: 'E2EE_CIPHERTEXT_REQUIRED' }, 400);
    const body = typeof b.body === 'string' ? b.body.trim() : '';
    if (!body || body.length > AGENT_POST_MAX) return d.bad('body must be 1..4000 characters', 400);
    const fields = { kind: 'text', body };
    const agent = cleanAgentMeta(b.agent);
    if (agent) fields.metadata = { agent };
    if (b.reply_to && (d.messages.get(cid) || []).some((x) => x.id === b.reply_to)) fields.reply_to = b.reply_to;
    const msg = await d.pushPersistent(cid, entry.bot_id, fields);
    const bot = d.usersById.get(entry.bot_id);
    await d.notify(d.notifyEnv(), conv.members, {
      kind: 'message', conversation_id: cid, sender_id: entry.bot_id, sealed: false,
      title: (bot && bot.display_name) || entry.display_name, body: d.notifyMessagePreview('text', body),
    });
    if (typeof d.deliverMessageWebhooks === 'function') {
      await d.deliverMessageWebhooks(conv, msg, bot || { id: entry.bot_id, kind: 'bot', display_name: entry.display_name });
    }
    return d.json({ id: msg.id, sequence: msg.sequence }, 201);
  }

  // GET agent/host/rooms/:id/messages?limit=30 — recent text for group context.
  async function recent(host, cid, url) {
    const conv = await d.loadConversation(cid);
    const bots = (await lookup.managedBots(host.id)).map((e) => e.bot_id);
    if (!conv || !conv.members.some((id) => bots.includes(id))) return d.json({ error: 'room not found' }, 404);
    const limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit')) || 30));
    const list = (d.messages.get(cid) || []).filter((x) => !x.unsent && (x.kind === 'text' || x.kind === 'report')).slice(-limit);
    return d.json({
      conversation: { id: conv.id, kind: conv.kind, title: conv.title || '', members: conv.members },
      messages: list.map((x) => {
        const u = d.usersById.get(x.sender_id);
        return { id: x.id, sender_id: x.sender_id, sender_name: (u && u.display_name) || '', sender_kind: d.userKind(u),
          body: String(x.body || '').slice(0, 2000), mentions: (x.metadata && x.metadata.mentions) || [], created_at: x.created_at };
      }),
    });
  }

  // POST agent/host/token/rotate — a fresh 30-day host token; the old one is revoked.
  async function rotate(host) {
    const db = d.db();
    const id = d.uid();
    const token = `cf-bot-${crypto.randomUUID()}`;
    const expiresAt = Date.now() + TOKEN_TTL_MS;
    await db.prepare("INSERT INTO luno_bot_tokens (id, token_hash, bot_id, rooms_json, ops_json, expires_at, revoked, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, datetime('now'))")
      .bind(id, await d.sha256Hex(token), host.id, JSON.stringify(host.botScope.rooms), JSON.stringify(host.botScope.ops), expiresAt).run();
    await db.prepare('UPDATE luno_bot_tokens SET revoked = 1 WHERE id = ?').bind(host.botScope.id).run();
    await d.persistAudit(host.id, 'agent.host_token_rotate', host.id, { token_id: id });
    return d.json({ id, token, expires_at: expiresAt }, 201);
  }

  return { post, recent, rotate };
}
