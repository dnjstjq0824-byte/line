// lunotalk-cli backend support:
// 1. Long-lived personal/room-scoped Agent API keys (`cf-key-...`) stored hashed in D1.
// 2. Room listing / message / `since` cursor helpers shared by `/api/v1/rooms*`.
// 3. Outbound HMAC-SHA256 signed room webhooks (`luno_room_webhooks`).
// Zero module-level Maps/Sets: 100% D1-backed so every Cloudflare isolate agrees.

const ROOM_CLI_KEY_MIN_TTL = 60;
const ROOM_CLI_KEY_MAX_TTL = 365 * 86400;
const ROOM_CLI_KEY_DEFAULT_TTL = 30 * 86400;
const ROOM_CLI_WEBHOOK_TIMEOUT_MS = 5000;
const ROOM_CLI_MAX_WEBHOOKS = 10;

function roomCliJsonArr(raw, fallback) {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : fallback;
  } catch {
    return fallback;
  }
}

async function roomCliHmacHex(secret, payload) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function createRoomCli(d) {
  async function authAgentKey(token) {
    const db = d.db();
    if (!db) return null;
    await d.ensureSchema();
    const row = await db
      .prepare('SELECT id, user_id, label, rooms_json, ops_json, expires_at, revoked FROM luno_agent_keys WHERE token_hash = ?')
      .bind(await d.sha256Hex(token))
      .first()
      .catch(() => null);
    if (!row || row.revoked || Number(row.expires_at) <= Date.now()) return null;
    const rooms = roomCliJsonArr(row.rooms_json, null);
    const ops = roomCliJsonArr(row.ops_json, null);
    if (!rooms || !ops) return null;
    let user = d.usersById.get(row.user_id) || (await d.loadUserFromD1(row.user_id));
    if (!user) return null;
    const standing = await db.prepare('SELECT state, email_verified FROM users WHERE id = ?').bind(row.user_id).first().catch(() => null);
    const state = standing?.state || user.state || 'active';
    if (state === 'suspended' || state === 'deleted' || (await d.isBanned(row.user_id))) return null;
    return {
      ...user,
      state,
      email_verified: standing && standing.email_verified !== undefined && standing.email_verified !== null
        ? (Number(standing.email_verified) === 0 ? 0 : 1)
        : user.email_verified,
      agentScope: {
        id: row.id,
        label: row.label || '',
        rooms,
        ops,
        expires_at: Number(row.expires_at),
      },
    };
  }

  function agentScopeAllows(me, op, roomId) {
    const s = me && me.agentScope;
    if (!s) return true;
    if (!s.ops.includes(op)) return false;
    if (!roomId) return true;
    return s.rooms.includes('*') || s.rooms.includes(roomId);
  }

  function isAgentKeyRouteAllowed(p, method) {
    if (method === 'GET' && (p === 'me' || p === 'rooms' || p === 'conversations')) return true;
    if (method === 'GET' && /^(?:rooms|conversations)\/[\w-]+$/.test(p)) return true;
    if (/^(?:rooms|conversations)\/[\w-]+\/messages$/.test(p)) return method === 'GET' || method === 'POST';
    if (method === 'GET' && /^conversations\/[\w-]+\/sync$/.test(p)) return true;
    if (/^rooms\/[\w-]+\/webhooks$/.test(p)) return method === 'GET' || method === 'POST';
    if (/^rooms\/[\w-]+\/webhooks\/[\w-]+$/.test(p)) return method === 'DELETE';
    if (/^rooms\/[\w-]+\/webhooks\/[\w-]+\/test$/.test(p)) return method === 'POST';
    return false;
  }

  function canAccessRoom(me, cid) {
    if (d.userKind(me) === 'bot') {
      const s = me.botScope;
      if (!s) return false;
      if (Array.isArray(s.ops) && s.ops.includes('host')) return true;
      return Array.isArray(s.rooms) && s.rooms.includes(cid) && (s.ops.includes('read') || s.ops.includes('post') || s.ops.includes('propose'));
    }
    if (me.agentScope) {
      return agentScopeAllows(me, 'read', cid) || agentScopeAllows(me, 'post', cid);
    }
    return true;
  }

  function decorateCliMessage(decorated, cid) {
    return {
      ...decorated,
      room_id: cid,
      message_id: decorated.id,
      text: decorated.body ?? '',
    };
  }

  function decorateCliRoom(summary) {
    return {
      ...summary,
      room_id: summary.id,
    };
  }

  // Resolves ?since=<sequence|message_id|iso_timestamp> against memory or D1.
  async function resolveSinceSequence(cid, rawSince) {
    if (rawSince === null || rawSince === undefined || rawSince === '') return { seq: 0, found: true };
    const s = String(rawSince).trim();
    if (/^\d+$/.test(s)) return { seq: Number(s), found: true };
    const memHit = (d.messages.get(cid) || []).find((x) => x.id === s);
    if (memHit) return { seq: Number(memHit.sequence) || 0, found: true };
    const db = d.db();
    if (db) {
      await d.ensureSchema();
      const row = await db
        .prepare('SELECT sequence FROM luno_messages WHERE conversation_id = ? AND id = ?')
        .bind(cid, s)
        .first()
        .catch(() => null);
      if (row) return { seq: Number(row.sequence) || 0, found: true };
      const ts = Date.parse(s);
      if (!Number.isNaN(ts)) {
        const iso = new Date(ts).toISOString();
        const atRow = await db
          .prepare('SELECT COALESCE(MAX(sequence), 0) AS seq FROM luno_messages WHERE conversation_id = ? AND created_at <= ?')
          .bind(cid, iso)
          .first()
          .catch(() => null);
        return { seq: Number(atRow?.seq || 0), found: true };
      }
      return { seq: Number.MAX_SAFE_INTEGER, found: false };
    }
    const ts = Date.parse(s);
    if (!Number.isNaN(ts)) {
      const list = d.messages.get(cid) || [];
      let maxSeq = 0;
      for (const m of list) {
        if (Date.parse(m.created_at) <= ts && Number(m.sequence) > maxSeq) maxSeq = Number(m.sequence);
      }
      return { seq: maxSeq, found: true };
    }
    return { seq: Number.MAX_SAFE_INTEGER, found: false };
  }

  async function handleAgentKeyRoutes(p, method, request, me) {
    if (p !== 'agent/keys' && !/^agent\/keys\/[\w-]+$/.test(p)) return null;
    if (d.userKind(me) === 'bot' || me.agentScope) {
      return d.json({ error: 'interactive user session required' }, 403);
    }
    const db = d.db();
    if (!db) return d.json({ error: 'agent keys require a configured database' }, 501);
    await d.ensureSchema();

    if (p === 'agent/keys' && method === 'GET') {
      const { results } = await db
        .prepare('SELECT id, label, rooms_json, ops_json, expires_at, revoked, created_at FROM luno_agent_keys WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
        .bind(me.id)
        .all()
        .catch(() => ({ results: [] }));
      const keys = (results || []).map((r) => ({
        id: r.id,
        label: r.label || '',
        rooms: roomCliJsonArr(r.rooms_json, ['*']),
        ops: roomCliJsonArr(r.ops_json, ['read', 'post']),
        expires_at: Number(r.expires_at),
        revoked: !!r.revoked,
        created_at: r.created_at,
      }));
      return d.json({ keys });
    }

    if (p === 'agent/keys' && method === 'POST') {
      if (!(await d.rateLimit('rl:agentkeys:' + me.id, 30))) {
        return d.json({ error: 'too many requests', code: 'RATE_LIMITED' }, 429);
      }
      const b = await d.readJson(request);
      const label = d.clip(String(b.label || 'lunotalk-cli'), 60);
      const rooms = Array.isArray(b.rooms) && b.rooms.length
        ? Array.from(new Set(b.rooms.map((r) => d.clip(String(r || ''), 128)).filter(Boolean)))
        : ['*'];
      const ops = Array.isArray(b.ops) && b.ops.length
        ? Array.from(new Set(b.ops.map((o) => String(o)).filter((o) => o === 'read' || o === 'post' || o === 'webhook')))
        : ['read', 'post'];
      if (!rooms.length) return d.bad('rooms must not be empty', 400);
      if (!ops.length) return d.bad('at least one op (read, post, webhook) is required', 400);
      const ttl = b.ttl_sec === undefined ? ROOM_CLI_KEY_DEFAULT_TTL : Number(b.ttl_sec);
      if (!Number.isInteger(ttl) || ttl < ROOM_CLI_KEY_MIN_TTL || ttl > ROOM_CLI_KEY_MAX_TTL) {
        return d.bad(`ttl_sec must be ${ROOM_CLI_KEY_MIN_TTL}..${ROOM_CLI_KEY_MAX_TTL}`, 400);
      }
      for (const r of rooms) {
        if (r === '*') continue;
        await d.hydrateDurableConversation(r).catch(() => null);
        const conv = d.conversations.get(r);
        if (!conv || !conv.members.includes(me.id)) {
          return d.json({ error: `room not found or forbidden: ${r}` }, 404);
        }
      }
      const id = d.uid();
      const token = `cf-key-${crypto.randomUUID()}`;
      const expiresAt = Date.now() + ttl * 1000;
      await db
        .prepare("INSERT INTO luno_agent_keys (id, token_hash, user_id, label, rooms_json, ops_json, expires_at, revoked, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, datetime('now'))")
        .bind(id, await d.sha256Hex(token), me.id, label, JSON.stringify(rooms), JSON.stringify(ops), expiresAt)
        .run();
      await d.persistAudit(me.id, 'agent.key_issue', id, { rooms, ops });
      return d.json({ id, token, user_id: me.id, label, rooms, ops, expires_at: expiresAt }, 201);
    }

    const delMatch = p.match(/^agent\/keys\/([\w-]+)$/);
    if (delMatch && method === 'DELETE') {
      const res = await db
        .prepare('UPDATE luno_agent_keys SET revoked = 1 WHERE id = ? AND user_id = ?')
        .bind(delMatch[1], me.id)
        .run()
        .catch(() => null);
      if (!res || !res.meta || Number(res.meta.changes) < 1) return d.json({ error: 'key not found' }, 404);
      await d.persistAudit(me.id, 'agent.key_revoke', delMatch[1]);
      return d.json({ status: 'revoked', id: delMatch[1] });
    }
    return null;
  }

  async function sendSignedWebhook(hook, eventName, payloadObj) {
    const db = d.db();
    const rawBody = JSON.stringify(payloadObj);
    const ts = String(Date.now());
    const deliveryId = d.uid();
    const signature = await roomCliHmacHex(hook.secret, `${ts}.${rawBody}`);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ROOM_CLI_WEBHOOK_TIMEOUT_MS);
    let status = 0;
    let errMsg = '';
    try {
      const res = await fetch(hook.endpoint_url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Luno-Event': eventName,
          'X-Luno-Delivery': deliveryId,
          'X-Luno-Timestamp': ts,
          'X-Luno-Signature': `sha256=${signature}`,
        },
        body: rawBody,
        signal: ctrl.signal,
      });
      status = res.status;
      if (!res.ok) errMsg = `HTTP ${res.status}`;
    } catch (err) {
      status = 0;
      errMsg = String(err && err.message ? err.message : err).slice(0, 200);
    } finally {
      clearTimeout(timer);
    }
    if (db) {
      await db
        .prepare("UPDATE luno_room_webhooks SET last_status = ?, last_error = ?, last_delivered_at = datetime('now') WHERE id = ?")
        .bind(status, errMsg, hook.id)
        .run()
        .catch(() => null);
    }
    return { delivered: status >= 200 && status < 300, status, error: errMsg, delivery_id: deliveryId };
  }

  async function deliverMessageWebhooks(conv, msg, sender) {
    const db = d.db();
    if (!db || !conv || !msg) return;
    await d.ensureSchema();
    const rows = (
      await db
        .prepare('SELECT id, room_id, endpoint_url, secret, events_json, ignore_bots FROM luno_room_webhooks WHERE room_id = ? AND active = 1')
        .bind(conv.id)
        .all()
        .catch(() => ({ results: [] }))
    ).results || [];
    if (!rows.length) return;
    const kind = d.userKind(sender);
    const payload = {
      event: 'message.created',
      room_id: conv.id,
      conversation_id: conv.id,
      id: msg.id,
      message_id: msg.id,
      sequence: msg.sequence,
      kind: msg.kind,
      sender_id: msg.sender_id,
      sender_name: (sender && sender.display_name) || '',
      sender_kind: kind,
      body: msg.body ?? '',
      text: msg.body ?? '',
      metadata: msg.metadata || {},
      created_at: msg.created_at,
    };
    const jobs = [];
    for (const hook of rows) {
      if (Number(hook.ignore_bots) !== 0 && kind === 'bot') continue;
      const events = roomCliJsonArr(hook.events_json, ['message.created']);
      if (!events.includes('message.created') && !events.includes('*')) continue;
      jobs.push(sendSignedWebhook(hook, 'message.created', payload));
    }
    if (!jobs.length) return;
    const work = Promise.allSettled(jobs);
    const ctx = d.ctx();
    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(work);
    } else {
      await work;
    }
  }

  async function handleRoomWebhookRoutes(p, method, request, me, cid, conv) {
    const baseMatch = p.match(/^rooms\/[\w-]+\/webhooks$/);
    const itemMatch = p.match(/^rooms\/[\w-]+\/webhooks\/([\w-]+)$/);
    const testMatch = p.match(/^rooms\/[\w-]+\/webhooks\/([\w-]+)\/test$/);
    if (!baseMatch && !itemMatch && !testMatch) return null;

    if (d.userKind(me) === 'bot') return d.json({ error: 'forbidden' }, 403);
    if (me.agentScope && !agentScopeAllows(me, 'webhook', cid)) return d.json({ error: 'forbidden' }, 403);
    if (conv.kind === 'group' && !d.convPrivileged(conv, me.id) && me.role !== 'admin') {
      return d.json({ error: 'room admin privileges required for webhooks' }, 403);
    }
    const db = d.db();
    if (!db) return d.json({ error: 'webhooks require a configured database' }, 501);
    await d.ensureSchema();

    if (baseMatch && method === 'GET') {
      const { results } = await db
        .prepare('SELECT id, room_id, owner_id, endpoint_url, events_json, ignore_bots, active, last_status, last_error, last_delivered_at, created_at FROM luno_room_webhooks WHERE room_id = ? ORDER BY created_at DESC')
        .bind(cid)
        .all()
        .catch(() => ({ results: [] }));
      return d.json({
        webhooks: (results || []).map((r) => ({
          id: r.id,
          room_id: r.room_id,
          owner_id: r.owner_id,
          endpoint_url: r.endpoint_url,
          events: roomCliJsonArr(r.events_json, ['message.created']),
          ignore_bots: Number(r.ignore_bots) !== 0,
          active: Number(r.active) !== 0,
          has_secret: true,
          last_status: Number(r.last_status || 0),
          last_error: r.last_error || '',
          last_delivered_at: r.last_delivered_at || '',
          created_at: r.created_at,
        })),
      });
    }

    if (baseMatch && method === 'POST') {
      const b = await d.readJson(request);
      const urlErr = d.httpsPublicUrlError(b.endpoint_url);
      if (urlErr) return d.json({ error: urlErr }, 400);
      const cntRow = await db
        .prepare('SELECT COUNT(*) AS n FROM luno_room_webhooks WHERE room_id = ? AND active = 1')
        .bind(cid)
        .first()
        .catch(() => ({ n: 0 }));
      if (Number(cntRow?.n || 0) >= ROOM_CLI_MAX_WEBHOOKS) {
        return d.bad(`maximum ${ROOM_CLI_MAX_WEBHOOKS} webhooks per room`, 400);
      }
      const events = Array.isArray(b.events) && b.events.length
        ? Array.from(new Set(b.events.map((e) => String(e)).filter((e) => e === 'message.created' || e === '*')))
        : ['message.created'];
      if (!events.length) return d.bad('events must include message.created', 400);
      const ignoreBots = b.ignore_bots === false ? 0 : 1;
      const secret = (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, '');
      const id = d.uid();
      await db
        .prepare("INSERT INTO luno_room_webhooks (id, room_id, owner_id, endpoint_url, secret, events_json, ignore_bots, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, datetime('now'))")
        .bind(id, cid, me.id, String(b.endpoint_url), secret, JSON.stringify(events), ignoreBots)
        .run();
      await d.persistAudit(me.id, 'room.webhook_create', cid, { webhook_id: id });
      return d.json({
        id,
        room_id: cid,
        endpoint_url: String(b.endpoint_url),
        events,
        ignore_bots: ignoreBots !== 0,
        signing_secret_once: secret,
      }, 201);
    }

    if (itemMatch && method === 'DELETE') {
      const res = await db
        .prepare('DELETE FROM luno_room_webhooks WHERE id = ? AND room_id = ?')
        .bind(itemMatch[1], cid)
        .run()
        .catch(() => null);
      if (!res || !res.meta || Number(res.meta.changes) < 1) return d.json({ error: 'webhook not found' }, 404);
      await d.persistAudit(me.id, 'room.webhook_delete', cid, { webhook_id: itemMatch[1] });
      return d.json({ status: 'deleted', id: itemMatch[1] });
    }

    if (testMatch && method === 'POST') {
      const hook = await db
        .prepare('SELECT id, room_id, endpoint_url, secret FROM luno_room_webhooks WHERE id = ? AND room_id = ? AND active = 1')
        .bind(testMatch[1], cid)
        .first()
        .catch(() => null);
      if (!hook) return d.json({ error: 'webhook not found' }, 404);
      const testMsg = {
        event: 'luno.webhook_test',
        room_id: cid,
        conversation_id: cid,
        id: d.uid(),
        message_id: '',
        sequence: 0,
        kind: 'text',
        sender_id: me.id,
        sender_name: me.display_name || me.handle || 'LUNO',
        sender_kind: 'user',
        body: 'LUNO webhook test',
        text: 'LUNO webhook test',
        created_at: new Date().toISOString(),
      };
      testMsg.message_id = testMsg.id;
      const out = await sendSignedWebhook(hook, 'luno.webhook_test', testMsg);
      return d.json(out, out.delivered ? 200 : 502);
    }

    return null;
  }

  return {
    authAgentKey,
    agentScopeAllows,
    isAgentKeyRouteAllowed,
    canAccessRoom,
    decorateCliMessage,
    decorateCliRoom,
    resolveSinceSequence,
    handleAgentKeyRoutes,
    deliverMessageWebhooks,
    handleRoomWebhookRoutes,
  };
}
