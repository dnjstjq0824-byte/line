// GCP 원격 개발: 호스트 토큰 하나로 모든 프로젝트 봇의 작업을 가져가고 끝낸다.
// (봇마다 따로 폴링하면 요청 수가 프로젝트 수만큼 늘어난다.)
// 러너는 가져가자마자 자기 큐에 넣고 complete 하므로 잠금은 2분이면 된다.
import { keys } from './agent_meta.mjs';

const LOCK_MS = 120 * 1000;
const HEALTH_WRITE_MS = 25 * 1000;
const HEALTH_FIELDS = ['ok', 'total', 'paid_keys', 'claude', 'gemini', 'codex', 'muse', 'hermes', 'cpu', 'mem_mb', 'disk', 'at'];

export function createAgentHostJobs(d, lookup) {
  const lastHealth = new Map();

  async function writeHealth(host, presence) {
    if (!presence || typeof presence !== 'object') return;
    const prev = lastHealth.get(host.id) || 0;
    if (Date.now() - prev < HEALTH_WRITE_MS) return;
    lastHealth.set(host.id, Date.now());
    const health = presence.health && typeof presence.health === 'object' ? presence.health : {};
    const projects = presence.projects && typeof presence.projects === 'object' ? presence.projects : {};
    const value = {
      at: Date.now(), version: d.clip(String(presence.version || ''), 40),
      queue: Math.max(0, Math.min(999, Number(presence.queue) || 0)),
      health: Object.fromEntries(HEALTH_FIELDS.filter((k) => health[k] !== undefined && health[k] !== null)
        .map((k) => [k, typeof health[k] === 'number' ? health[k] : String(health[k]).slice(0, 40)])),
      projects: Object.fromEntries(Object.entries(projects).slice(0, 60).map(([k, v]) => [String(k).slice(0, 20), String(v).slice(0, 12)])),
    };
    await lookup.putConfig(keys.health(host.id), value).catch(() => null);
  }

  // POST agent/host/claim { presence }
  async function claim(request, host) {
    const db = d.db();
    const body = await d.readJson(request).catch(() => ({}));
    await writeHealth(host, body && body.presence);
    if (await d.botKilled()) return d.json({ error: 'bot work halted by operator', code: 'LLM_KILLED' }, 403);
    const bots = (await lookup.managedBots(host.id)).map((e) => e.bot_id);
    if (!bots.length) return d.json({ job: null });
    const ph = bots.map(() => '?').join(',');
    await db.prepare(`UPDATE luno_bot_jobs SET status = 'failed', error = 'max attempts exceeded', updated_at = datetime('now')
      WHERE bot_id IN (${ph}) AND status != 'done' AND status != 'failed' AND attempts >= max_attempts`).bind(...bots).run().catch(() => null);
    for (let i = 0; i < 3; i++) {
      const cand = await db.prepare(`SELECT id FROM luno_bot_jobs WHERE bot_id IN (${ph}) AND attempts < max_attempts
        AND (status = 'queued' OR (status = 'running' AND lock_expires_at < ?)) ORDER BY created_at, rowid LIMIT 1`)
        .bind(...bots, Date.now()).first().catch(() => null);
      if (!cand) return d.json({ job: null });
      const until = Date.now() + LOCK_MS;
      const upd = await db.prepare(`UPDATE luno_bot_jobs SET status = 'running', attempts = attempts + 1, locked_by = ?, lock_expires_at = ?,
        updated_at = datetime('now') WHERE id = ? AND (status = 'queued' OR (status = 'running' AND lock_expires_at < ?))`)
        .bind(host.botScope.id, until, cand.id, Date.now()).run().catch(() => null);
      if (upd && upd.meta && Number(upd.meta.changes) === 1) {
        const job = await db.prepare('SELECT id, bot_id, room_id, kind, payload_json, attempts FROM luno_bot_jobs WHERE id = ?').bind(cand.id).first();
        let payload = {};
        try { payload = JSON.parse(job.payload_json); } catch { payload = {}; }
        return d.json({ job: { id: job.id, bot_id: job.bot_id, room_id: job.room_id, kind: job.kind, payload, attempts: job.attempts, locked_until: until } });
      }
    }
    return d.json({ job: null });
  }

  // POST agent/host/jobs/:id/complete { status: done|failed, result?, error? }
  async function complete(request, host, jobId) {
    const db = d.db();
    const b = await d.readJson(request);
    if (b.status !== 'done' && b.status !== 'failed') return d.bad('status must be done or failed', 400);
    const job = await db.prepare('SELECT id, bot_id, status, locked_by FROM luno_bot_jobs WHERE id = ?').bind(jobId).first().catch(() => null);
    const mine = job && (await lookup.managedBots(host.id)).some((e) => e.bot_id === job.bot_id);
    if (!mine) return d.json({ error: 'job not found' }, 404);
    if (job.status !== 'running' || job.locked_by !== host.botScope.id) return d.json({ error: 'job is not locked by this host' }, 409);
    await db.prepare(`UPDATE luno_bot_jobs SET status = ?, result_json = ?, error = ?, locked_by = NULL, lock_expires_at = 0, updated_at = datetime('now') WHERE id = ?`)
      .bind(b.status, d.clip(JSON.stringify(b.result ?? null), 4000), b.status === 'failed' ? d.clip(String(b.error || 'failed'), 500) : '', jobId).run();
    const day = new Date().toISOString().slice(0, 10);
    await db.prepare(`INSERT INTO luno_bot_usage (bot_id, day, requests, tokens) VALUES (?, ?, 1, 0)
      ON CONFLICT (bot_id, day) DO UPDATE SET requests = requests + 1`).bind(job.bot_id, day).run().catch(() => null);
    return d.json({ status: b.status, id: jobId });
  }

  return { claim, complete };
}
