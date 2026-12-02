// GCP 원격 개발 S1: VM의 projects.registry.json → 프로젝트마다 봇 유저 1명.
// 봇은 지우지 않는다(빠진 프로젝트는 VM이 status:'archived'로 보낸다).
// 허용목록의 사람(=PO 계정)마다 봇과 친구 + 1:1방 + 그 방 허용을 만든다.
import { cleanProject } from './agent_meta.mjs';

const MAX_PROJECTS = 60;

export function createAgentRegistry(d, lookup) {
  async function ownerIds(db) {
    const rows = await db.prepare("SELECT ref_id FROM luno_bot_allowlist WHERE kind = 'user'").all().catch(() => null);
    return ((rows && rows.results) || []).map((r) => r.ref_id);
  }

  async function linkOwner(db, ownerId, bot) {
    const owner = d.usersById.get(ownerId) || await d.loadUserFromD1(ownerId, 'user');
    if (!owner || d.userKind(owner) === 'bot') return null;
    const at = new Date().toISOString();
    for (const [a, b] of [[ownerId, bot.id], [bot.id, ownerId]]) {
      d.friendships.set(`${a}:${b}`, true);
      await db.prepare("INSERT OR IGNORE INTO friends (user_id, friend_id, status, is_favorite, created_at) VALUES (?, ?, 'accepted', 0, ?)")
        .bind(a, b, at).run();
    }
    const room = await d.createDurableConversation({ kind: 'direct', title: bot.display_name, members: [ownerId, bot.id] });
    await lookup.allowRoom(room.id);
    return room.id;
  }

  async function upsert(db, host, p, owners) {
    const prior = await lookup.getConfig(lookup.keys.project(p.slug));
    if (prior && prior.host_id !== host.id) return { slug: p.slug, error: 'slug is registered by another host' };
    let bot = prior ? (d.usersById.get(prior.bot_id) || await d.loadUserFromD1(prior.bot_id, 'user')) : null;
    if (!bot) {
      const made = await d.createBotUser(p.display_name, p.handle);
      if (made.error) return { slug: p.slug, error: made.error };
      bot = made.bot;
    } else if (bot.display_name !== p.display_name) {
      await db.prepare("UPDATE users SET display_name = ?, updated_at = datetime('now') WHERE id = ?").bind(p.display_name, bot.id).run();
      bot.display_name = p.display_name;
    }
    const entry = { ...p, handle: bot.handle, bot_id: bot.id, host_id: host.id, updated_at: Date.now() };
    await lookup.putConfig(lookup.keys.project(p.slug), entry);
    await lookup.putConfig(lookup.keys.bot(bot.id), p.slug);
    const rooms = [];
    if (p.status !== 'archived') for (const o of owners) { const r = await linkOwner(db, o, bot); if (r) rooms.push(r); }
    return { slug: p.slug, bot_id: bot.id, handle: bot.handle, display_name: bot.display_name, status: p.status, rooms };
  }

  // POST agent/host/registry { projects: [...] }
  return async function sync(request, host) {
    const db = d.db();
    if (!db) return d.json({ error: 'registry requires a configured database' }, 501);
    await d.ensureSchema();
    const b = await d.readJson(request);
    const list = Array.isArray(b.projects) ? b.projects : [];
    if (!list.length || list.length > MAX_PROJECTS) return d.bad(`projects must have 1..${MAX_PROJECTS} entries`, 400);
    const owners = await ownerIds(db);
    const out = [];
    for (const raw of list) {
      const p = cleanProject(raw);
      out.push(p ? await upsert(db, host, p, owners) : { slug: String(raw && raw.slug || ''), error: 'invalid slug or handle' });
    }
    lookup.forget();
    await d.persistAudit(host.id, 'agent.registry', host.id, { count: out.length });
    return d.json({ projects: out, owners: owners.length });
  };
}
