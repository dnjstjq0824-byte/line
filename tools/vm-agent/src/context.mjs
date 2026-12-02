// 러너 전체가 공유하는 상태(ctx): 설정·클라이언트·작업 기록·잠금·CLI 큐·레지스트리·상태.
import { HostClient } from './luno/client.mjs';
import { createTaskStore } from './tasks/store.mjs';
import { createProjectLocks } from './queue/project-lock.mjs';
import { createCliQueue } from './queue/cli-queue.mjs';
import { healthNow, loggedIn } from './health/health.mjs';
import { paidKeysIn } from './executors/zero-cost-guard.mjs';

export function createContext(cfg, token) {
  const client = new HostClient({ baseUrl: cfg.baseUrl, token });
  const tasks = createTaskStore(cfg.stateDir);
  const locks = createProjectLocks(cfg.lockDir);
  const cliQueue = createCliQueue();
  const projects = new Map(); // slug -> registry entry (with repoPath)
  const bots = new Map();     // bot_id -> { slug, rooms }

  // Concurrency=1 per CLI: in-process queue + a file lock shared with the Hermes adapter process.
  const withCli = (engine, fn) => cliQueue.run(engine, async () => {
    const release = await locks.acquire(`cli-${engine}`, 'runner');
    try { return await fn(); } finally { release(); }
  });

  const ctx = {
    cfg, client, tasks, locks, cliQueue, withCli,
    running: new Map(),
    project: (slug) => projects.get(slug) || null,
    slugOfBot: (botId) => (bots.get(botId) || {}).slug || '',
    healthNow: () => healthNow(cfg),
    loggedIn: () => loggedIn(healthNow(cfg)),
    blocked() {
      if (paidKeysIn(process.env).length) return '러너 환경에 유료 API 키가 있어 실행하지 않습니다(관리자 확인 필요)';
      const h = healthNow(cfg);
      if (Number(h.paid_keys) > 0) return `VM에서 유료 API 키 ${h.paid_keys}건이 발견되어 실행하지 않습니다(verify-cli-auth.sh 확인)`;
      return '';
    },
    say: (task, card) => client.post({ botId: task.botId, roomId: task.roomId, body: card.body, agent: card.agent || undefined, replyTo: task.messageId }),
    setRegistry(entries, map) {
      projects.clear();
      for (const e of entries) projects.set(e.slug, e);
      bots.clear();
      for (const m of map) bots.set(m.bot_id, { slug: m.slug, rooms: m.rooms || [] });
    },
    roomsOf: (slug) => [...bots.entries()].filter(([, v]) => v.slug === slug).flatMap(([id, v]) => v.rooms.map((r) => ({ botId: id, roomId: r }))),
    projectStatuses() {
      const out = {};
      for (const slug of projects.keys()) {
        const active = tasks.active(slug);
        const last = tasks.last(slug);
        out[slug] = active.length ? 'running' : last && last.state === 'failed' ? 'error' : 'idle';
      }
      return out;
    },
  };
  return ctx;
}
