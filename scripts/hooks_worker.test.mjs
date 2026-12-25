import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { handleHooksRequest } from '../deploy/luno-hooks/worker.js';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite');

function makeD1() {
  const raw = new DatabaseSync(':memory:');
  return {
    raw,
    prepare(sql) {
      let args = [];
      const stmt = {
        bind(...a) { args = a; return stmt; },
        async run() {
          const info = raw.prepare(sql).run(...args);
          return { meta: { changes: info.changes } };
        },
        async first() {
          return raw.prepare(sql).get(...args) ?? null;
        },
        async all() {
          return { results: raw.prepare(sql).all(...args) };
        },
      };
      return stmt;
    },
  };
}

function sign(secret, ts, body) {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex');
}

test('luno-hooks: verifies X-Luno-Signature, stores message.created, enforces Muse read token, and tracks cursor', async () => {
  const db = makeD1();
  const secret = 'test-signing-secret-123456';
  const readToken = 'muse-read-token-xyz';
  const env = { DB: db, WEBHOOK_SIGNING_SECRET: secret, MUSE_READ_TOKEN: readToken };

  try {
    // Reject bad or missing signature with 401
    const rawMsg = JSON.stringify({
      event: 'message.created',
      room_id: 'f191dcab-2591-4853-a2b0-a4af634b2e9c',
      message_id: 'msg-1',
      sequence: 101,
      sender_id: 'u-1',
      sender_name: '배원섭',
      sender_kind: 'user',
      text: '뮤즈야 확인해봐',
      created_at: '2026-12-25T07:40:00.000Z',
    });
    const ts = String(Date.now());
    const badRes = await handleHooksRequest(new Request('https://hooks.lunotalk.com/muse', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Luno-Event': 'message.created',
        'X-Luno-Delivery': 'deliv-1',
        'X-Luno-Timestamp': ts,
        'X-Luno-Signature': 'sha256=' + '0'.repeat(64),
      },
      body: rawMsg,
    }), env);
    assert.equal(badRes.status, 401);

    // Valid signature stores event cleanly
    const okRes = await handleHooksRequest(new Request('https://hooks.lunotalk.com/muse', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Luno-Event': 'message.created',
        'X-Luno-Delivery': 'deliv-1',
        'X-Luno-Timestamp': ts,
        'X-Luno-Signature': sign(secret, ts, rawMsg),
      },
      body: rawMsg,
    }), env);
    assert.equal(okRes.status, 200);
    const okBody = await okRes.json();
    assert.equal(okBody.verified, true);
    assert.equal(okBody.stored, true);

    // Test delivery event also stored
    const rawTest = JSON.stringify({
      event: 'luno.webhook_test',
      room_id: 'f191dcab-2591-4853-a2b0-a4af634b2e9c',
      message_id: 'test-1',
      text: 'LUNO webhook test',
    });
    const testRes = await handleHooksRequest(new Request('https://hooks.lunotalk.com/muse', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Luno-Event': 'luno.webhook_test',
        'X-Luno-Delivery': 'deliv-test-1',
        'X-Luno-Timestamp': ts,
        'X-Luno-Signature': sign(secret, ts, rawTest),
      },
      body: rawTest,
    }), env);
    assert.equal(testRes.status, 200);

    // Pull endpoint rejects missing / bad token
    assert.equal((await handleHooksRequest(new Request('https://hooks.lunotalk.com/muse/messages'), env)).status, 401);
    assert.equal((await handleHooksRequest(new Request('https://hooks.lunotalk.com/muse/messages', {
      headers: { Authorization: 'Bearer wrong' },
    }), env)).status, 401);

    // Pull /muse/messages returns only message.created by default
    const msgPull = await handleHooksRequest(new Request('https://hooks.lunotalk.com/muse/messages?room_id=f191dcab-2591-4853-a2b0-a4af634b2e9c', {
      headers: { Authorization: `Bearer ${readToken}` },
    }), env);
    assert.equal(msgPull.status, 200);
    const msgData = await msgPull.json();
    assert.equal(msgData.count, 1);
    assert.equal(msgData.messages[0].text, '뮤즈야 확인해봐');
    assert.equal(msgData.messages[0].sender_name, '배원섭');

    // Pull /muse/events includes test event too; since filters cleanly
    const allEvents = await (await handleHooksRequest(new Request('https://hooks.lunotalk.com/muse/events', {
      headers: { Authorization: `Bearer ${readToken}` },
    }), env)).json();
    assert.equal(allEvents.count, 2);

    const sincePull = await (await handleHooksRequest(new Request(`https://hooks.lunotalk.com/muse/events?since=${msgData.next_since}`, {
      headers: { Authorization: `Bearer ${readToken}` },
    }), env)).json();
    assert.equal(sincePull.count, 1);
    assert.equal(sincePull.events[0].event, 'luno.webhook_test');
  } finally {
    db.raw.close();
  }
});
