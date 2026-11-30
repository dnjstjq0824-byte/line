// Busy-room hydration must stay under D1's bound-parameter cap (classic 100).
// Prod 2026-11-30: POST to a 100+ message room 500'd in hydrateReactions
// ("D1_ERROR: too many SQL variables"), breaking runner room posts since
// 11-20. The D1 fake below enforces the prod cap so chunking regressions
// go red here instead of 500 in production.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeD1, F24_CONSENT } from './test_helpers.mjs';

const D1_PROD_PARAM_CAP = 100;

function capD1(db) {
  const innerPrepare = db.prepare.bind(db);
  let maxParams = 0;
  return {
    ...db,
    prepare(sql) {
      const st = innerPrepare(sql);
      const origBind = st.bind.bind(st);
      st.bind = (...p) => {
        maxParams = Math.max(maxParams, p.length);
        if (p.length > D1_PROD_PARAM_CAP) {
          throw new Error(`D1_ERROR: too many SQL variables (prod cap ${D1_PROD_PARAM_CAP}, got ${p.length})`);
        }
        return origBind(...p);
      };
      return st;
    },
    _maxParams: () => maxParams,
  };
}

let chunkSerial = 0;
async function chunkIsolate(db, extraEnv = {}) {
  const mod = await import(`./cf_worker.js?chunk=${++chunkSerial}`);
  const env = { ...(db ? { DB: db } : {}), ...extraEnv };
  const api = (path, method = 'GET', body = null, token = null) =>
    mod.default.fetch(new Request(`https://localhost/api/v1/${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === null ? undefined : JSON.stringify(body),
    }), env);
  return { api };
}

test('busy room: post stays 201 past the D1 parameter cap (chunked hydration)', async () => {
  const db = capD1(makeD1());
  try {
    const { api } = await chunkIsolate(db);
    const pw = 'Str0ng!Passw0rd';
    const mk = async (email) => {
      const reg = await (await api('auth/register', 'POST', { ...F24_CONSENT, email, password: pw, display_name: email.split('@')[0] })).json();
      const login = await (await api('auth/login', 'POST', { email, password: pw })).json();
      return { id: reg.id, token: login.access_token };
    };
    const a = await mk('chunk-a@luno-test.local');
    const b = await mk('chunk-b@luno-test.local');
    const room = await (await api('conversations', 'POST', { kind: 'group', title: 'Busy', member_ids: [b.id] }, a.token)).json();
    // 150 D1 rows from 150 distinct (nonexistent) senders: exercises both
    // hydrateReactions and hydrateUsersByIds past the cap.
    const ins = db.raw.prepare('INSERT INTO luno_messages (id, conversation_id, sender_id, client_id, sequence, kind, body, metadata, reply_to, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (let i = 1; i <= 150; i++) {
      ins.run(`chunk-m-${i}`, room.id, `ghost-sender-${i}`, null, i, 'text', `history ${i}`, null, null, new Date(Date.now() - (150 - i) * 1000).toISOString());
    }
    const res = await api(`conversations/${room.id}/messages`, 'POST', { body: 'still works past 100' }, a.token);
    assert.equal(res.status, 201, `post status (max params seen: ${db._maxParams()})`);
    assert.ok(db._maxParams() <= D1_PROD_PARAM_CAP, `no query exceeds the D1 cap (saw ${db._maxParams()})`);
    const back = await (await api(`conversations/${room.id}/messages?limit=5`, 'GET', null, a.token)).json();
    assert.ok((back.messages || []).some((m) => m.body === 'still works past 100'), 'new message readable');
  } finally { db.raw.close(); }
});
