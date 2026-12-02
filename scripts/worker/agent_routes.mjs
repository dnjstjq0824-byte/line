// GCP 원격 개발 API 진입점. cf_worker.js 가 의존성(d)을 넘겨 한 번 만든다.
//   호스트 토큰(ops에 'host'): agent/host/{registry,claim,jobs/:id/complete,post,rooms/:id/messages,token/rotate}
//   사람: GET agent/status, POST conversations/:id/agent-actions
import { createAgentLookup } from './agent_lookup.mjs';
import { createAgentRegistry } from './agent_registry.mjs';
import { createAgentHostJobs } from './agent_host_jobs.mjs';
import { createAgentHostPost } from './agent_host_post.mjs';
import { createAgentUser } from './agent_user.mjs';

export function isAgentHost(me) {
  return !!(me && me.kind === 'bot' && me.botScope && Array.isArray(me.botScope.ops) && me.botScope.ops.includes('host'));
}

export function createAgentRoutes(d) {
  const lookup = createAgentLookup(d);
  const registry = createAgentRegistry(d, lookup);
  const jobs = createAgentHostJobs(d, lookup);
  const poster = createAgentHostPost(d, lookup);
  const user = createAgentUser(d, lookup);

  async function hostRoute(p, method, request, url, me) {
    if (!isAgentHost(me)) return d.json({ error: 'forbidden' }, 403);
    if (!d.db()) return d.json({ error: 'agent host requires a configured database' }, 501);
    await d.ensureSchema();
    if (!(await d.rateLimit('rl:agenthost:' + me.id, 240))) return d.json({ error: 'too many requests', code: 'RATE_LIMITED' }, 429);
    let m;
    if (p === 'agent/host/registry' && method === 'POST') return registry(request, me);
    if (p === 'agent/host/claim' && method === 'POST') return jobs.claim(request, me);
    if ((m = p.match(/^agent\/host\/jobs\/([\w-]+)\/complete$/)) && method === 'POST') return jobs.complete(request, me, m[1]);
    if (p === 'agent/host/post' && method === 'POST') return poster.post(request, me);
    if ((m = p.match(/^agent\/host\/rooms\/([\w-]+)\/messages$/)) && method === 'GET') return poster.recent(me, m[1], url);
    if (p === 'agent/host/token/rotate' && method === 'POST') return poster.rotate(me);
    return d.json({ error: 'not found' }, 404);
  }

  // Returns a Response for agent routes, or null to fall through.
  async function handle(p, method, request, url, me) {
    if (p.startsWith('agent/host/')) return hostRoute(p, method, request, url, me);
    if (!me || me.kind === 'bot') return null;
    let m;
    if (p === 'agent/status' && method === 'GET') return user.status(me);
    if ((m = p.match(/^conversations\/([\w-]+)\/agent-actions$/)) && method === 'POST') return user.action(request, me, m[1]);
    return null;
  }

  return { handle, lookup };
}
