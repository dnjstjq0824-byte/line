// LUNO VM 러너 진입점(systemd luno-vm-agent.service). 작업 가져오기 → 처리, 레지스트리 동기화,
// 호스트 토큰 7일마다 갱신, CLI 인증 변화 알림. 들어오는 포트는 없다(바깥 방향 HTTPS만).
import { writeFileSync, readFileSync, existsSync, mkdirSync, appendFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, loadToken, tokenPath } from './config.mjs';
import { createContext } from './context.mjs';
import { handleJob } from './jobs.mjs';
import { scanRegistry } from './registry/scan.mjs';
import { syncRegistry, loadRegistryMap } from './registry/sync.mjs';
import { healthAlerts } from './health/alerts.mjs';

const VERSION = 'vm-agent/1.0.0';
const ROTATE_EVERY_MS = 7 * 24 * 3600 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const cfg = loadConfig();
mkdirSync(cfg.stateDir, { recursive: true });
const logFile = join(cfg.stateDir, 'agent.log');
const log = (msg) => { const line = `${new Date().toISOString()} ${msg}`; console.log(line); try { appendFileSync(logFile, line + '\n'); } catch { /* best effort */ } };
const ctx = createContext(cfg, loadToken());

async function refreshRegistry() {
  const entries = await scanRegistry(cfg);
  let map;
  try { map = await syncRegistry(ctx.client, entries, cfg.stateDir, log); } catch (err) { log(`registry sync failed: ${err.message}`); map = loadRegistryMap(cfg.stateDir); }
  ctx.setRegistry(entries, map);
  log(`registry: ${entries.length} projects, ${map.length} bots`);
}

async function rotateIfDue() {
  const stamp = join(cfg.stateDir, 'token-rotated-at');
  const last = existsSync(stamp) ? Number(readFileSync(stamp, 'utf8')) : 0;
  if (Date.now() - last < ROTATE_EVERY_MS) return;
  const res = await ctx.client.rotate();
  writeFileSync(tokenPath() + '.tmp', res.token + '\n', { mode: 0o600 });
  renameSync(tokenPath() + '.tmp', tokenPath());
  ctx.client.token = res.token;
  writeFileSync(stamp, String(Date.now()));
  log(`host token rotated (expires ${new Date(res.expires_at).toISOString()})`);
}

async function alertRooms(texts) {
  for (const text of texts) for (const r of ctx.roomsOf(cfg.alertSlug)) {
    await ctx.client.post({ botId: r.botId, roomId: r.roomId, body: text }).catch((e) => log(`alert post failed: ${e.message}`));
  }
}

async function main() {
  log(`${VERSION} starting (pid ${process.pid})`);
  const interrupted = ctx.tasks.markInterrupted();
  await refreshRegistry();
  for (const t of interrupted) await ctx.say(t, { body: `⚠️ [${t.id}] 러너가 재시작되어 이 작업은 중단됐습니다. 다시 보내 주세요.` }).catch(() => {});
  let lastRegistry = Date.now();
  let prevHealth = null;
  for (;;) {
    const health = ctx.healthNow();
    const alerts = healthAlerts(prevHealth, health);
    if (alerts.length) await alertRooms(alerts);
    prevHealth = health;
    let job = null;
    try {
      job = await ctx.client.claim({ version: VERSION, queue: ctx.cliQueue.size(), health, projects: ctx.projectStatuses() });
      if (job) await handleJob(ctx, job, log);
      await rotateIfDue().catch((e) => log(`token rotate failed: ${e.message}`));
    } catch (err) {
      log(`claim failed: ${err.status || ''} ${err.message}`);
      await sleep(err.status === 401 ? 60000 : 10000);
    }
    if (Date.now() - lastRegistry > cfg.registryEveryMin * 60000) { lastRegistry = Date.now(); await refreshRegistry().catch((e) => log(`registry: ${e.message}`)); }
    await sleep(job ? 300 : ctx.running.size ? cfg.pollMs : cfg.idlePollMs);
  }
}

main().catch((err) => { log(`fatal: ${err && err.stack}`); process.exit(1); });
