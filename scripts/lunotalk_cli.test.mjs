import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { makeD1, F24_CONSENT } from './test_helpers.mjs';

const PW = 'Str0ng!Passw0rd';
let serial = 0;

async function isolate(db, extraEnv = {}) {
  const mod = await import(`./cf_worker.js?lcli=${++serial}`);
  const env = { DB: db, DURABLE_CONVERSATIONS: 'true', STANDALONE_HOSTS: 'api.lunotalk.com', ...extraEnv };
  const rawFetch = (path, method = 'GET', body = null, headers = {}, base = 'https://localhost/api/v1/') =>
    mod.default.fetch(
      new Request(`${base}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
        body: body === null ? undefined : JSON.stringify(body),
      }),
      env
    );
  const api = (path, method = 'GET', body = null, token = null, base = 'https://localhost/api/v1/') =>
    rawFetch(path, method, body, token ? { Authorization: `Bearer ${token}` } : {}, base);
  return { api, rawFetch };
}

const signup = async (api, email) => {
  const r = await api('auth/register', 'POST', {
    ...F24_CONSENT,
    email,
    password: PW,
    display_name: email.split('@')[0],
  });
  assert.equal(r.status, 201, `register ${email}`);
  return (await r.json()).id;
};

const login = async (api, email) =>
  (await (await api('auth/login', 'POST', { email, password: PW })).json()).access_token;

test('lunotalk-cli: agent keys enforce scope, X-API-Key, least privilege, and immediate revoke', async () => {
  const db = makeD1();
  try {
    const plain = await isolate(db);
    const ownerId = await signup(plain.api, 'cli-owner@luno-test.local');
    const peerId = await signup(plain.api, 'cli-peer@luno-test.local');
    const { api, rawFetch } = await isolate(db, { ADMIN_USER_IDS: ownerId });
    const ownerTok = await login(api, 'cli-owner@luno-test.local');
    const peerTok = await login(api, 'cli-peer@luno-test.local');

    const roomA = await (await api('conversations', 'POST', { kind: 'group', title: 'Room A', member_ids: [peerId] }, ownerTok)).json();
    const roomB = await (await api('conversations', 'POST', { kind: 'group', title: 'Room B', member_ids: [peerId] }, ownerTok)).json();

    // Issue scoped cf-key- for roomA only
    const issued = await api('agent/keys', 'POST', { label: 'muse-vm', rooms: [roomA.id], ops: ['read', 'post'] }, ownerTok);
    assert.equal(issued.status, 201);
    const keyData = await issued.json();
    assert.match(keyData.token, /^cf-key-/);

    // Listing omits secret hash
    const listRes = await (await api('agent/keys', 'GET', null, ownerTok)).json();
    assert.equal(listRes.keys.length, 1);
    assert.ok(!('token_hash' in listRes.keys[0]));

    // Works via X-API-Key header & shows only roomA
    const roomsRes = await rawFetch('rooms', 'GET', null, { 'X-API-Key': keyData.token });
    assert.equal(roomsRes.status, 200);
    const roomsJson = await roomsRes.json();
    assert.deepEqual(roomsJson.rooms.map((r) => r.id), [roomA.id]);

    // Enforces room scope and blocks privileged routes
    assert.equal((await api(`rooms/${roomB.id}/messages`, 'GET', null, keyData.token)).status, 403);
    assert.equal((await api('wallet/send', 'POST', { to_user_id: peerId, amount: 1 }, keyData.token)).status, 403);
    assert.equal((await api('admin/stats', 'GET', null, keyData.token)).status, 403);
    assert.equal((await api('agent/keys', 'POST', { label: 'nested' }, keyData.token)).status, 403);

    // Peer cannot revoke owner's key
    assert.equal((await api(`agent/keys/${keyData.id}`, 'DELETE', null, peerTok)).status, 404);

    // Owner revoke bites immediately
    assert.equal((await api(`agent/keys/${keyData.id}`, 'DELETE', null, ownerTok)).status, 200);
    assert.equal((await api('rooms', 'GET', null, keyData.token)).status, 401);
  } finally {
    db.raw.close();
  }
});

test('lunotalk-cli: bot token supports /rooms, /rooms/:id/messages?since, and POST {text} while /conversations stays 403', async () => {
  const db = makeD1();
  try {
    const plain = await isolate(db);
    const adminId = await signup(plain.api, 'cli-admin@luno-test.local');
    const humanId = await signup(plain.api, 'cli-human@luno-test.local');
    const { api } = await isolate(db, { ADMIN_USER_IDS: adminId });
    const adminTok = await login(api, 'cli-admin@luno-test.local');
    const humanTok = await login(api, 'cli-human@luno-test.local');

    const bot = await (await api('admin/bots', 'POST', { display_name: 'Muse', handle: 'muse_cli' }, adminTok)).json();
    const roomA = await (await api('conversations', 'POST', { kind: 'group', title: 'Alpha', member_ids: [bot.id] }, humanTok)).json();
    const roomB = await (await api('conversations', 'POST', { kind: 'group', title: 'Beta', member_ids: [bot.id] }, humanTok)).json();

    const m1 = await (await api(`conversations/${roomA.id}/messages`, 'POST', { body: 'first' }, humanTok)).json();
    const m2 = await (await api(`rooms/${roomA.id}/messages`, 'POST', { text: 'second' }, humanTok)).json();
    assert.equal(m2.text, 'second');

    const botTok = (
      await (
        await api(`admin/bots/${bot.id}/tokens`, 'POST', { rooms: [roomA.id], ops: ['read', 'post'] }, adminTok)
      ).json()
    ).token;

    // Preserve L-06 invariant: GET /conversations remains 403 for bots
    assert.equal((await api('conversations', 'GET', null, botTok)).status, 403);

    // /rooms returns only scoped roomA
    const cold = await isolate(db, { ADMIN_USER_IDS: adminId });
    const botRooms = await (await cold.api('rooms', 'GET', null, botTok)).json();
    assert.deepEqual(botRooms.rooms.map((r) => r.id), [roomA.id]);
    assert.equal((await cold.api(`rooms/${roomB.id}`, 'GET', null, botTok)).status, 403);

    // since=<message_id> and since=<sequence> return strictly newer messages
    const afterId = await (await cold.api(`rooms/${roomA.id}/messages?since=${m1.id}`, 'GET', null, botTok)).json();
    assert.deepEqual(afterId.messages.map((x) => x.text), ['second']);
    const afterSeq = await (await cold.api(`rooms/${roomA.id}/messages?since=${m2.sequence}`, 'GET', null, botTok)).json();
    assert.deepEqual(afterSeq.messages, []);

    // Bot sends reply using cli.py {"text": ...} payload
    const sent = await cold.api(`rooms/${roomA.id}/messages`, 'POST', { text: 'Muse ACK' }, botTok);
    assert.equal(sent.status, 201);
    const sentBody = await sent.json();
    assert.equal(sentBody.text, 'Muse ACK');
    assert.equal(sentBody.room_id, roomA.id);
    assert.equal(sentBody.sender_id, bot.id);
  } finally {
    db.raw.close();
  }
});

test('lunotalk-cli: room webhooks validate HTTPS, deliver HMAC-signed events, skip bot echoes, and test/delete', async () => {
  const db = makeD1();
  const realFetch = globalThis.fetch;
  const deliveries = [];
  globalThis.fetch = async (url, init = {}) => {
    deliveries.push({ url: String(url), headers: init.headers || {}, body: init.body || '' });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  try {
    const plain = await isolate(db);
    const ownerId = await signup(plain.api, 'wh-owner@luno-test.local');
    const memberId = await signup(plain.api, 'wh-member@luno-test.local');
    const { api } = await isolate(db, { ADMIN_USER_IDS: ownerId });
    const ownerTok = await login(api, 'wh-owner@luno-test.local');
    const memberTok = await login(api, 'wh-member@luno-test.local');

    const bot = await (await api('admin/bots', 'POST', { display_name: 'Muse', handle: 'muse_wh' }, ownerTok)).json();
    const room = await (await api('conversations', 'POST', { kind: 'group', title: 'HookRoom', member_ids: [memberId, bot.id] }, ownerTok)).json();
    const botTok = (
      await (await api(`admin/bots/${bot.id}/tokens`, 'POST', { rooms: [room.id], ops: ['read', 'post'] }, ownerTok)).json()
    ).token;

    // SSRF / non-HTTPS validation + privilege boundary
    assert.equal((await api(`rooms/${room.id}/webhooks`, 'POST', { endpoint_url: 'http://hooks.example.test/cb' }, ownerTok)).status, 400);
    assert.equal((await api(`rooms/${room.id}/webhooks`, 'POST', { endpoint_url: 'https://127.0.0.1/cb' }, ownerTok)).status, 400);
    assert.equal((await api(`rooms/${room.id}/webhooks`, 'POST', { endpoint_url: 'https://hooks.example.test/cb' }, memberTok)).status, 403);
    assert.equal((await api(`rooms/${room.id}/webhooks`, 'POST', { endpoint_url: 'https://hooks.example.test/cb' }, botTok)).status, 403);

    // Owner registers signed webhook
    const regRes = await api(`rooms/${room.id}/webhooks`, 'POST', { endpoint_url: 'https://hooks.example.test/muse' }, ownerTok);
    assert.equal(regRes.status, 201);
    const hook = await regRes.json();
    assert.ok(hook.signing_secret_once);

    // GET hides secret
    const hooksList = await (await api(`rooms/${room.id}/webhooks`, 'GET', null, ownerTok)).json();
    assert.equal(hooksList.webhooks.length, 1);
    assert.ok(!('secret' in hooksList.webhooks[0]));
    assert.equal(hooksList.webhooks[0].has_secret, true);

    // Human message triggers signed webhook
    deliveries.length = 0;
    assert.equal((await api(`conversations/${room.id}/messages`, 'POST', { body: 'deploy check' }, memberTok)).status, 201);
    assert.equal(deliveries.length, 1);
    const d = deliveries[0];
    assert.equal(d.url, 'https://hooks.example.test/muse');
    const ts = d.headers['X-Luno-Timestamp'];
    const expectedSig = 'sha256=' + crypto.createHmac('sha256', hook.signing_secret_once).update(`${ts}.${d.body}`).digest('hex');
    assert.equal(d.headers['X-Luno-Signature'], expectedSig);
    const payload = JSON.parse(d.body);
    assert.equal(payload.event, 'message.created');
    assert.equal(payload.room_id, room.id);
    assert.equal(payload.text, 'deploy check');

    // Bot reply must NOT re-trigger webhook (ignore_bots = true)
    assert.equal((await api(`rooms/${room.id}/messages`, 'POST', { text: 'bot ack' }, botTok)).status, 201);
    assert.equal(deliveries.length, 1);

    // Test delivery endpoint works
    const testRes = await api(`rooms/${room.id}/webhooks/${hook.id}/test`, 'POST', {}, ownerTok);
    assert.equal(testRes.status, 200);
    assert.equal(deliveries.length, 2);
    assert.equal(JSON.parse(deliveries[1].body).event, 'luno.webhook_test');

    // Failed webhook records last_error for UI diagnosis
    const failReg = await api(`rooms/${room.id}/webhooks`, 'POST', { endpoint_url: 'https://hooks.example.test/fail' }, ownerTok);
    assert.equal(failReg.status, 201);
    const failHook = await failReg.json();
    globalThis.fetch = async () => new Response('down', { status: 503 });
    const failTest = await api(`rooms/${room.id}/webhooks/${failHook.id}/test`, 'POST', {}, ownerTok);
    assert.equal(failTest.status, 502);
    const listAfterFail = await (await api(`rooms/${room.id}/webhooks`, 'GET', null, ownerTok)).json();
    const recordedFail = listAfterFail.webhooks.find((w) => w.id === failHook.id);
    assert.equal(recordedFail.last_status, 503);
    assert.equal(recordedFail.last_error, 'HTTP 503');
    assert.equal(await (await api(`rooms/${room.id}/webhooks/${failHook.id}`, 'DELETE', null, ownerTok)).status, 200);

    // Delete stops deliveries
    assert.equal((await api(`rooms/${room.id}/webhooks/${hook.id}`, 'DELETE', null, ownerTok)).status, 200);
    assert.equal((await api(`rooms/${room.id}/messages`, 'POST', { text: 'after delete' }, memberTok)).status, 201);
    assert.equal(deliveries.length, 2);
  } finally {
    globalThis.fetch = realFetch;
    db.raw.close();
  }
});

test('lunotalk-cli: bare /rooms endpoints, sender_name on cold isolate, read-only keys, rate limit, and zero plaintext logs', async () => {
  const db = makeD1();
  try {
    const plain = await isolate(db);
    const u1Id = await signup(plain.api, 'u1-agent@luno-test.local');
    const u2Id = await signup(plain.api, 'u2-agent@luno-test.local');
    const u1Tok = await login(plain.api, 'u1-agent@luno-test.local');
    const u2Tok = await login(plain.api, 'u2-agent@luno-test.local');

    const room = await (await plain.api('conversations', 'POST', { kind: 'group', title: 'BareRoom', member_ids: [u2Id] }, u1Tok)).json();
    const msg1 = await (await plain.api(`rooms/${room.id}/messages`, 'POST', { text: 'hello bare' }, u2Tok)).json();

    // Read-only key: can read, cannot post
    const roRes = await (await plain.api('agent/keys', 'POST', { label: 'ro-muse', rooms: ['*'], ops: ['read'] }, u1Tok)).json();
    const rwRes = await (await plain.api('agent/keys', 'POST', { label: 'rw-muse', rooms: ['*'], ops: ['read', 'post'] }, u1Tok)).json();
    assert.equal((await plain.api(`rooms/${room.id}/messages`, 'POST', { text: 'blocked' }, roRes.token, 'https://api.lunotalk.com/')).status, 403);

    // Cold isolate: bare https://api.lunotalk.com/rooms & /rooms/:id/messages?since=... include all 6 required fields with non-empty sender_name
    const cold = await isolate(db, { AGENT_KEY_RATE_LIMIT: '12' });
    const listBare = await cold.api('rooms', 'GET', null, roRes.token, 'https://api.lunotalk.com/');
    assert.equal(listBare.status, 200);
    assert.ok((await listBare.json()).rooms.map((r) => r.id).includes(room.id));

    const sentBare = await cold.api(`rooms/${room.id}/messages`, 'POST', { text: 'reply from rw' }, rwRes.token, 'https://localhost/');
    assert.equal(sentBare.status, 201);

    const freshIsolate = await isolate(db);
    const msgRes = await freshIsolate.api(`rooms/${room.id}/messages?since=${msg1.id}`, 'GET', null, roRes.token, 'https://api.lunotalk.com/');
    assert.equal(msgRes.status, 200);
    const msgs = (await msgRes.json()).messages;
    assert.equal(msgs.length, 1);
    const m = msgs[0];
    assert.ok(m.id);
    assert.equal(m.room_id, room.id);
    assert.equal(m.sender_id, u1Id);
    assert.equal(m.sender_name, 'u1-agent');
    assert.equal(m.text, 'reply from rw');
    assert.ok(m.created_at);

    // Per-key rate limit enforces 429 cleanly
    for (let i = 0; i < 12; i++) {
      const r = await cold.api('rooms', 'GET', null, rwRes.token, 'https://api.lunotalk.com/');
      if (i === 11) {
        assert.equal(r.status, 429);
        assert.equal((await r.json()).code, 'RATE_LIMITED');
      }
    }

    // Security: raw API keys never appear in audit logs or key table rows
    const audits = db.raw.prepare('SELECT detail, target FROM luno_audit').all();
    const keyRows = db.raw.prepare('SELECT id, token_hash FROM luno_agent_keys').all();
    const dump = JSON.stringify({ audits, keyRows });
    assert.ok(!dump.includes(roRes.token));
    assert.ok(!dump.includes(rwRes.token));
  } finally {
    db.raw.close();
  }
});
