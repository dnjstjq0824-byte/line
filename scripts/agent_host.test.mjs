// GCP remote dev server side (docs/GCP_LUNO_HERMES_BLUEPRINT.md): host token,
// project-bot registry, Zero-Slash 1:1 routing, group @mention isolation,
// loop guard, inline buttons and the status badge. Real sqlite, no model.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeD1, F24_CONSENT } from './test_helpers.mjs';

const PW = 'Str0ng!Passw0rd';
let serial = 0;
async function isolate(db, extraEnv = {}) {
  const mod = await import(`./cf_worker.js?agh=${++serial}`);
  const env = { DB: db, DURABLE_CONVERSATIONS: 'true', ...extraEnv };
  const api = (path, method = 'GET', body = null, token = null) =>
    mod.default.fetch(new Request(`https://localhost/api/v1/${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === null ? undefined : JSON.stringify(body),
    }), env);
  return { api };
}
const signup = async (api, email) => {
  const r = await api('auth/register', 'POST', { ...F24_CONSENT, email, password: PW, display_name: email.split('@')[0] });
  assert.equal(r.status, 201, `register ${email}`);
  return (await r.json()).id;
};
const login = async (api, email) => (await (await api('auth/login', 'POST', { email, password: PW })).json()).access_token;

async function world() {
  const db = makeD1();
  const plain = await isolate(db);
  const adminId = await signup(plain.api, 'agh-admin@luno-test.local');
  const { api } = await isolate(db, { LLM_ENABLED: 'true', ADMIN_USER_IDS: adminId });
  const admin = await login(api, 'agh-admin@luno-test.local');
  const ownerId = await signup(api, 'agh-owner@luno-test.local');
  const owner = await login(api, 'agh-owner@luno-test.local');
  const otherId = await signup(api, 'agh-other@luno-test.local');
  const other = await login(api, 'agh-other@luno-test.local');
  await api('admin/llm/allowlist', 'POST', { kind: 'user', ref_id: ownerId }, admin);
  const hostBot = await (await api('admin/bots', 'POST', { display_name: 'LUNO 작업 서버', handle: 'luno_host' }, admin)).json();
  const hostMint = await api(`admin/bots/${hostBot.id}/tokens`, 'POST', { ops: ['host'], ttl_sec: 3600 }, admin);
  assert.equal(hostMint.status, 201);
  const host = (await hostMint.json()).token;
  const reg = await api('agent/host/registry', 'POST', { projects: [
    { slug: 'luno_dev', display_name: 'LUNO', workspace_path: '/workspace/projects/luno_dev', git_repo: 'https://tok@github.com/a/line.git' },
    { slug: 'marketing', display_name: '마케팅' },
    { slug: 'alltravel', display_name: '여행' },
    { slug: 'luno', display_name: '예약어' },
  ] }, host);
  assert.equal(reg.status, 200);
  const projects = (await reg.json()).projects;
  const [luno, mkt, trv] = projects;
  const jobs = (kind) => db.raw.prepare('SELECT bot_id, room_id, kind, payload_json FROM luno_bot_jobs WHERE kind = ? ORDER BY rowid').all(kind)
    .map((r) => ({ bot_id: r.bot_id, room_id: r.room_id, payload: JSON.parse(r.payload_json) }));
  const allJobs = () => db.raw.prepare('SELECT COUNT(*) AS n FROM luno_bot_jobs').get().n;
  return { db, isolate, api, admin, owner, ownerId, other, otherId, host, hostBot, projects, luno, mkt, trv, jobs, allJobs };
}

test('registry: one bot per project, owner linked by friendship and an allowed 1:1 room', async () => {
  const w = await world();
  try {
    assert.equal(w.luno.handle, 'luno_dev');
    assert.equal(w.luno.rooms.length, 1, 'owner DM room created');
    assert.equal(w.projects[3].error, 'handle is not available', '"luno" stays reserved');
    const allowed = w.db.raw.prepare("SELECT ref_id FROM luno_bot_allowlist WHERE kind = 'room'").all().map((r) => r.ref_id);
    assert.ok(allowed.includes(w.luno.rooms[0]));
    const st = await (await w.api('agent/status', 'GET', null, w.owner)).json();
    assert.equal(st.projects.length, 3);
    assert.equal(st.projects.find((p) => p.slug === 'luno_dev').git_repo, 'https://github.com/a/line.git', 'credentials stripped from the repo url');
    const again = await (await w.api('agent/host/registry', 'POST', { projects: [{ slug: 'luno_dev', display_name: 'LUNO 메신저' }] }, w.host)).json();
    assert.equal(again.projects[0].bot_id, w.luno.bot_id, 're-sync keeps the same bot');
    const outsider = await (await w.api('agent/status', 'GET', null, w.other)).json();
    assert.deepEqual(outsider, { enabled: false, hosts: [], projects: [] });
  } finally { w.db.raw.close(); }
});

test('1:1 room: a plain sentence is work for that project bot, with the engine chip', async () => {
  const w = await world();
  try {
    const room = w.luno.rooms[0];
    assert.equal((await w.api(`conversations/${room}/messages`, 'POST', { body: '로그인 오류 고쳐줘', metadata: { engine: 'codex' } }, w.owner)).status, 201);
    const jobs = w.jobs('command');
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].bot_id, w.luno.bot_id);
    assert.equal(jobs[0].payload.body, '로그인 오류 고쳐줘');
    assert.equal(jobs[0].payload.natural, true);
    assert.equal(jobs[0].payload.engine, 'codex');
    await w.api(`conversations/${room}/messages`, 'POST', { body: '상태 알려줘', metadata: { engine: 'gpt-5' } }, w.owner);
    assert.equal(w.jobs('command')[1].payload.engine, 'auto', 'unknown engine falls back to auto');
  } finally { w.db.raw.close(); }
});

test('group: auto-allowed, silent without @, only mentioned bots answer, in mention order', async () => {
  const w = await world();
  try {
    const g = await (await w.api('conversations', 'POST', { kind: 'group', title: '공통', member_ids: [w.luno.bot_id, w.mkt.bot_id, w.trv.bot_id] }, w.owner)).json();
    const send = (body, mentions) => w.api(`conversations/${g.id}/messages`, 'POST', { body, metadata: mentions ? { mentions } : {} }, w.owner);
    await send('다들 안녕');
    await send('/dev 모두 고쳐');
    assert.equal(w.allJobs(), 0, 'no mention, no work (even with a slash)');
    await send('@luno_dev 로그인 오류 고쳐줘', [w.luno.bot_id]);
    let jobs = w.jobs('mention');
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].bot_id, w.luno.bot_id, '@luno_dev only');
    await send('@alltravel @luno_dev API 스펙 맞춰줘', [w.trv.bot_id, w.luno.bot_id]);
    jobs = w.jobs('mention').slice(1);
    assert.deepEqual(jobs.map((j) => j.bot_id), [w.trv.bot_id, w.luno.bot_id], 'queued in mention order');
    assert.deepEqual(jobs.map((j) => j.payload.mention_order), [0, 1]);
    assert.equal(jobs[0].payload.room_kind, 'group');
  } finally { w.db.raw.close(); }
});

test('loop guard: a bot reply naming another bot never becomes work', async () => {
  const w = await world();
  try {
    const g = await (await w.api('conversations', 'POST', { kind: 'group', title: 'loop', member_ids: [w.luno.bot_id, w.mkt.bot_id] }, w.owner)).json();
    const posted = await w.api('agent/host/post', 'POST', { bot_id: w.luno.bot_id, conversation_id: g.id, body: '@marketing 이것도 해 줘 /dev 해' }, w.host);
    assert.equal(posted.status, 201);
    assert.equal(w.allJobs(), 0);
    const ctx = await (await w.api(`agent/host/rooms/${g.id}/messages?limit=5`, 'GET', null, w.host)).json();
    const last = ctx.messages.at(-1);
    assert.equal(last.sender_kind, 'bot');
    assert.deepEqual(last.mentions, [], 'no mention metadata on bot text');
  } finally { w.db.raw.close(); }
});

test('host: claims across project bots, completes, and cannot touch normal room routes', async () => {
  const w = await world();
  try {
    const room = w.luno.rooms[0];
    await w.api(`conversations/${room}/messages`, 'POST', { body: '빌드 확인해줘' }, w.owner);
    const claim = await (await w.api('agent/host/claim', 'POST', { presence: { queue: 1, version: 't', health: { ok: 3, total: 4, paid_keys: 0, claude: 'OAUTH_OK', junk: 'x'.repeat(999) }, projects: { luno_dev: 'running' } } }, w.host)).json();
    assert.equal(claim.job.bot_id, w.luno.bot_id);
    assert.equal(claim.job.payload.body, '빌드 확인해줘');
    assert.equal((await w.api(`agent/host/jobs/${claim.job.id}/complete`, 'POST', { status: 'done', result: { task: 'L-0001' } }, w.host)).status, 200);
    assert.equal((await (await w.api('agent/host/claim', 'POST', {}, w.host)).json()).job, null);
    const asRoom = (await w.api(`conversations/${room}/messages`, 'POST', { body: 'hi' }, w.host)).status;
    assert.ok([403, 404].includes(asRoom), `host token is refused on room routes (got ${asRoom})`);
    const st = await (await w.api('agent/status', 'GET', null, w.owner)).json();
    assert.equal(st.hosts.length, 1);
    assert.equal(st.hosts[0].online, true);
    assert.equal(st.hosts[0].health.paid_keys, 0);
    assert.equal(st.hosts[0].health.junk, undefined, 'unknown health fields dropped');
    assert.equal(st.projects.find((p) => p.slug === 'luno_dev').status, 'running');
  } finally { w.db.raw.close(); }
});

test('buttons: only offered actions on project-bot messages, only for the allow-listed owner', async () => {
  const w = await world();
  try {
    const room = w.luno.rooms[0];
    const msg = await (await w.api('agent/host/post', 'POST', { bot_id: w.luno.bot_id, conversation_id: room, body: '작업 중…',
      agent: { task_id: 'L-0001', state: 'running', engine: 'claude', actions: ['stop', 'rm -rf'] } }, w.host)).json();
    const press = (action, token = w.owner) => w.api(`conversations/${room}/agent-actions`, 'POST', { message_id: msg.id, action }, token);
    assert.equal((await press('diff')).status, 409, 'not offered on this card');
    assert.equal((await press('stop')).status, 202);
    const ctl = w.jobs('control');
    assert.equal(ctl.length, 1);
    assert.deepEqual([ctl[0].payload.action, ctl[0].payload.task_id], ['stop', 'L-0001']);
    assert.equal((await press('stop', w.other)).status, 404, 'outsiders are not in the room');
  } finally { w.db.raw.close(); }
});

test('host token rotation revokes the old token', async () => {
  const w = await world();
  try {
    const res = await w.api('agent/host/token/rotate', 'POST', {}, w.host);
    assert.equal(res.status, 201);
    const fresh = (await res.json()).token;
    assert.equal((await w.api('agent/host/claim', 'POST', {}, fresh)).status, 200);
    assert.equal((await w.api('agent/host/claim', 'POST', {}, w.host)).status, 401);
  } finally { w.db.raw.close(); }
});

test('host post and context work on a cold isolate (room members come from D1)', async () => {
  const w = await world();
  const cold = await w.isolate(w.db, { LLM_ENABLED: 'true' });
  const room = w.luno.rooms[0];
  const posted = await cold.api('agent/host/post', 'POST', { bot_id: w.luno.bot_id, conversation_id: room, body: '[재인증 필요] gemini' }, w.host);
  assert.equal(posted.status, 201, 'a 1:1 room made on another isolate still accepts its bot');
  const ctx = await (await w.isolate(w.db, { LLM_ENABLED: 'true' })).api(`agent/host/rooms/${room}/messages?limit=5`, 'GET', null, w.host);
  assert.equal(ctx.status, 200);
  assert.equal((await ctx.json()).messages.at(-1).body, '[재인증 필요] gemini');
});
