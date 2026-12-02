// 헤르메스 전용 로컬 어댑터(systemd luno-hermes-adapter.service). 127.0.0.1 에만 열린다.
// POST /v1/chat/completions → 구독 CLI 텍스트 호출(유료 API 없음). CLI 동시 실행 1개는
// 러너와 같은 파일 잠금(/workspace/locks/cli-<engine>.lock)으로 지킨다.
import { createServer } from 'node:http';
import { loadConfig } from '../config.mjs';
import { createProjectLocks } from '../queue/project-lock.mjs';
import { runText } from '../executors/index.mjs';
import { assertNoPaidKeys } from '../executors/zero-cost-guard.mjs';
import { MODELS, toPrompt, pickEngine, completion, sseChunks } from './completions.mjs';

const MAX_BODY = 4 * 1024 * 1024;

export function createAdapter(cfg, { runner = runText } = {}) {
  const locks = createProjectLocks(cfg.lockDir);
  const send = (res, status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };

  async function chat(req, res) {
    let raw = '';
    for await (const chunk of req) { raw += chunk; if (raw.length > MAX_BODY) return send(res, 413, { error: { message: 'request too large' } }); }
    let body;
    try { body = JSON.parse(raw); } catch { return send(res, 400, { error: { message: 'invalid json' } }); }
    const picked = pickEngine(body.model, cfg.planner);
    const engine = cfg.engines.includes(picked) ? picked : cfg.planner;
    const release = await locks.acquire(`cli-${engine}`, 'adapter');
    let out;
    try { out = await runner(engine, toPrompt(body.messages), { timeoutMs: cfg.timeoutsMin.plan * 60000 }); } finally { release(); }
    if (!out.ok) return send(res, 502, { error: { message: `${engine} failed: ${out.error}`, type: 'cli_error' } });
    const model = String(body.model || engine);
    if (!body.stream) return send(res, 200, completion(model, out.text));
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    for (const c of sseChunks(model, out.text)) res.write(c);
    res.end();
  }

  return createServer((req, res) => {
    const path = (req.url || '').split('?')[0].replace(/\/+$/, '');
    if (req.method === 'GET' && path === '/v1/models') {
      return send(res, 200, { object: 'list', data: MODELS.map((id) => ({ id, object: 'model', owned_by: 'local-cli' })) });
    }
    if (req.method === 'POST' && path === '/v1/chat/completions') {
      return chat(req, res).catch((err) => send(res, 500, { error: { message: String(err && err.message) } }));
    }
    return send(res, 404, { error: { message: 'not found' } });
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  assertNoPaidKeys(process.env);
  const cfg = loadConfig();
  createAdapter(cfg).listen(cfg.adapterPort, '127.0.0.1', () => console.log(`hermes adapter on 127.0.0.1:${cfg.adapterPort}`));
}
