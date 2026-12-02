// GCP 원격 개발: 프로젝트 봇 조회와 방 자동 허용. D1(luno_bot_config)이 원본이고,
// isolate 메모리 캐시는 60초만 믿는다(다른 isolate가 레지스트리를 바꿀 수 있다).
import { keys, parseJson } from './agent_meta.mjs';

const TTL_MS = 60 * 1000;

export function createAgentLookup(d) {
  let cache = { at: 0, entries: [] };

  async function projectEntries(force = false) {
    const db = d.db();
    if (!db) return [];
    if (!force && Date.now() - cache.at < TTL_MS) return cache.entries;
    await d.ensureSchema();
    const rows = await db.prepare("SELECT value FROM luno_bot_config WHERE key LIKE 'agentproj:%'").all().catch(() => null);
    const entries = ((rows && rows.results) || []).map((r) => parseJson(r.value)).filter((e) => e && e.bot_id && e.slug);
    cache = { at: Date.now(), entries };
    return entries;
  }

  function forget() { cache = { at: 0, entries: [] }; }

  async function isProjectBot(userId) {
    if (!userId) return false;
    return (await projectEntries()).some((e) => e.bot_id === userId && e.status !== 'archived');
  }

  // Bots this host runs (registry entries it created).
  async function managedBots(hostId) {
    return (await projectEntries(true)).filter((e) => e.host_id === hostId);
  }

  async function allowRoom(roomId) {
    const db = d.db();
    if (!db || !roomId) return;
    await db.prepare("INSERT OR IGNORE INTO luno_bot_allowlist (kind, ref_id, created_at) VALUES ('room', ?, datetime('now'))")
      .bind(roomId).run().catch(() => null);
  }

  // A room that an allow-listed owner opens or grows with project bots in it
  // becomes a work room. Anyone else's room is left alone (fail closed).
  async function autoAllowRoom(conv, actorId) {
    if (!conv || !Array.isArray(conv.members)) return false;
    if (!(await d.botAllowListed('user', actorId))) return false;
    for (const id of conv.members) {
      if (id !== actorId && await isProjectBot(id)) { await allowRoom(conv.id); return true; }
    }
    return false;
  }

  async function putConfig(key, value) {
    const db = d.db();
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    await db.prepare('INSERT INTO luno_bot_config (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = ?')
      .bind(key, text, text).run();
  }

  async function getConfig(key) {
    const db = d.db();
    if (!db) return null;
    const row = await db.prepare('SELECT value FROM luno_bot_config WHERE key = ?').bind(key).first().catch(() => null);
    return row ? parseJson(row.value, row.value) : null;
  }

  return { projectEntries, forget, isProjectBot, managedBots, allowRoom, autoAllowRoom, putConfig, getConfig, keys };
}
