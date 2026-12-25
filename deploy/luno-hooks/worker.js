// LUNO Webhook Receiver Worker (`hooks.lunotalk.com`)
//
// Receives signed room webhooks (`POST /muse`), verifies `X-Luno-Signature`
// (`sha256=HMAC-SHA256(secret, "${timestamp}.${rawBody}")`), stores verified
// events in D1 (`luno_webhook_events`), and exposes token-authenticated read/ack
// endpoints for Muse (`GET /muse/messages`, `GET /muse/events`, `POST /muse/ack`).

const MAX_TS_DRIFT_MS = 5 * 60 * 1000;
const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS luno_webhook_events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    delivery_id TEXT NOT NULL UNIQUE,
    channel TEXT NOT NULL DEFAULT 'muse',
    event TEXT NOT NULL,
    room_id TEXT NOT NULL DEFAULT '',
    message_id TEXT NOT NULL DEFAULT '',
    sequence INTEGER NOT NULL DEFAULT 0,
    sender_id TEXT NOT NULL DEFAULT '',
    sender_name TEXT NOT NULL DEFAULT '',
    sender_kind TEXT NOT NULL DEFAULT 'user',
    text TEXT NOT NULL DEFAULT '',
    raw_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    received_at TEXT NOT NULL,
    signature_verified INTEGER NOT NULL DEFAULT 1
  )`,
  `CREATE INDEX IF NOT EXISTS idx_hooks_channel_room_seq ON luno_webhook_events(channel, room_id, seq)`,
  `CREATE INDEX IF NOT EXISTS idx_hooks_channel_event_seq ON luno_webhook_events(channel, event, seq)`,
  `CREATE TABLE IF NOT EXISTS luno_webhook_cursors (
    channel TEXT PRIMARY KEY,
    last_seq INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  )`,
];

let schemaReady = false;
async function ensureHooksSchema(db) {
  if (schemaReady || !db) return;
  for (const stmt of SCHEMA_STATEMENTS) {
    await db.prepare(stmt).run();
  }
  schemaReady = true;
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function constantTimeEqual(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  const len = Math.max(sa.length, sb.length);
  let diff = sa.length ^ sb.length;
  for (let i = 0; i < len; i++) {
    diff |= (sa.charCodeAt(i) || 0) ^ (sb.charCodeAt(i) || 0);
  }
  return diff === 0;
}

async function hmacSha256Hex(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

function configuredSecrets(env) {
  return String(env?.WEBHOOK_SIGNING_SECRET || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function readBearerOrHeaderToken(request) {
  const auth = request.headers.get('Authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return (request.headers.get('X-Muse-Token') || '').trim();
}

function authorizeReader(request, env) {
  const expected = String(env?.MUSE_READ_TOKEN || '').trim();
  if (!expected) return { ok: false, status: 503, error: 'MUSE_READ_TOKEN not configured' };
  const got = readBearerOrHeaderToken(request);
  if (!got || !constantTimeEqual(got, expected)) {
    return { ok: false, status: 401, error: 'unauthorized' };
  }
  return { ok: true };
}

function formatEventRow(r) {
  let metadata = {};
  try {
    const parsed = JSON.parse(r.raw_json || '{}');
    if (parsed && typeof parsed.metadata === 'object' && parsed.metadata) metadata = parsed.metadata;
  } catch {
    metadata = {};
  }
  return {
    seq: Number(r.seq),
    id: r.message_id || String(r.seq),
    message_id: r.message_id || '',
    delivery_id: r.delivery_id,
    channel: r.channel,
    event: r.event,
    room_id: r.room_id,
    sequence: Number(r.sequence || 0),
    sender_id: r.sender_id || '',
    sender_name: r.sender_name || '',
    sender_kind: r.sender_kind || 'user',
    text: r.text || '',
    body: r.text || '',
    metadata,
    created_at: r.created_at,
    received_at: r.received_at,
    signature_verified: Number(r.signature_verified) === 1,
  };
}

export async function handleHooksRequest(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method.toUpperCase();
  const db = env?.DB;

  if (method === 'GET' && (path === '/healthz' || path === '/')) {
    return json({ ok: true, service: 'luno-hooks', timestamp: new Date().toISOString() });
  }

  // Inbound signed webhook endpoint: POST /muse
  if (method === 'POST' && (path === '/muse' || path === '/hooks/muse')) {
    const secrets = configuredSecrets(env);
    if (!secrets.length) {
      return json({ ok: false, error: 'WEBHOOK_SIGNING_SECRET not configured' }, 503);
    }
    if (!db) {
      return json({ ok: false, error: 'D1 binding missing' }, 500);
    }

    const sigHeader = (request.headers.get('X-Luno-Signature') || '').trim();
    const tsHeader = (request.headers.get('X-Luno-Timestamp') || '').trim();
    if (!sigHeader.startsWith('sha256=') || !tsHeader) {
      return json({ ok: false, error: 'missing signature or timestamp header' }, 401);
    }

    const tsNum = Number(tsHeader);
    if (!Number.isFinite(tsNum) || Math.abs(Date.now() - tsNum) > MAX_TS_DRIFT_MS) {
      return json({ ok: false, error: 'timestamp out of allowed window' }, 401);
    }

    const rawBody = await request.text();
    const gotHex = sigHeader.slice('sha256='.length).toLowerCase();
    const signedPayload = `${tsHeader}.${rawBody}`;

    let verified = false;
    for (const secret of secrets) {
      const expectedHex = await hmacSha256Hex(secret, signedPayload);
      if (constantTimeEqual(gotHex, expectedHex)) {
        verified = true;
        break;
      }
    }
    if (!verified) {
      return json({ ok: false, error: 'invalid webhook signature' }, 401);
    }

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return json({ ok: false, error: 'invalid json payload' }, 400);
    }
    if (!payload || typeof payload !== 'object') {
      return json({ ok: false, error: 'payload must be a JSON object' }, 400);
    }

    await ensureHooksSchema(db);
    const event = String(request.headers.get('X-Luno-Event') || payload.event || 'message.created');
    const deliveryId = String(request.headers.get('X-Luno-Delivery') || payload.delivery_id || crypto.randomUUID());
    const roomId = String(payload.room_id || payload.conversation_id || '');
    const messageId = String(payload.message_id || payload.id || '');
    const seqNum = Number(payload.sequence || 0) || 0;
    const senderId = String(payload.sender_id || '');
    const senderName = String(payload.sender_name || '');
    const senderKind = String(payload.sender_kind || 'user');
    const text = String(payload.text ?? payload.body ?? '');
    const createdAt = String(payload.created_at || new Date().toISOString());
    const receivedAt = new Date().toISOString();

    await db
      .prepare(
        `INSERT OR IGNORE INTO luno_webhook_events
         (delivery_id, channel, event, room_id, message_id, sequence, sender_id, sender_name, sender_kind, text, raw_json, created_at, received_at, signature_verified)
         VALUES (?, 'muse', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      )
      .bind(
        deliveryId,
        event,
        roomId,
        messageId,
        seqNum,
        senderId,
        senderName,
        senderKind,
        text,
        rawBody,
        createdAt,
        receivedAt
      )
      .run();

    const row = await db
      .prepare('SELECT seq FROM luno_webhook_events WHERE delivery_id = ?')
      .bind(deliveryId)
      .first()
      .catch(() => null);

    return json({
      ok: true,
      verified: true,
      stored: true,
      seq: Number(row?.seq || 0),
      delivery_id: deliveryId,
      event,
      room_id: roomId,
      message_id: messageId,
    });
  }

  // Muse pull endpoints (token-authenticated)
  if (method === 'GET' && (path === '/muse/messages' || path === '/muse/events')) {
    const auth = authorizeReader(request, env);
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);
    if (!db) return json({ ok: false, error: 'D1 binding missing' }, 500);
    await ensureHooksSchema(db);

    const roomId = (url.searchParams.get('room_id') || '').trim();
    const eventFilter = (url.searchParams.get('event') || '').trim();
    const rawSince = (url.searchParams.get('since') || '').trim();
    const limit = Math.max(1, Math.min(200, Number(url.searchParams.get('limit') || 50) || 50));

    let sinceSeq = 0;
    if (rawSince) {
      if (/^\d+$/.test(rawSince)) {
        sinceSeq = Number(rawSince);
      } else {
        const hit = await db
          .prepare('SELECT seq FROM luno_webhook_events WHERE channel = ? AND (message_id = ? OR delivery_id = ?) ORDER BY seq DESC LIMIT 1')
          .bind('muse', rawSince, rawSince)
          .first()
          .catch(() => null);
        if (hit) {
          sinceSeq = Number(hit.seq || 0);
        } else {
          const ts = Date.parse(rawSince);
          if (!Number.isNaN(ts)) {
            const iso = new Date(ts).toISOString();
            const tsRow = await db
              .prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM luno_webhook_events WHERE channel = ? AND received_at <= ?')
              .bind('muse', iso)
              .first()
              .catch(() => null);
            sinceSeq = Number(tsRow?.seq || 0);
          } else {
            // Unknown cursor string returns no stale rows.
            sinceSeq = Number.MAX_SAFE_INTEGER;
          }
        }
      }
    }

    const clauses = ["channel = 'muse'", 'seq > ?'];
    const binds = [sinceSeq];
    if (roomId) {
      clauses.push('room_id = ?');
      binds.push(roomId);
    }
    if (eventFilter) {
      clauses.push('event = ?');
      binds.push(eventFilter);
    } else if (path === '/muse/messages') {
      // /muse/messages focuses on real chat messages unless caller specifies ?event=*
      clauses.push("event = 'message.created'");
    }

    const sql = `SELECT * FROM luno_webhook_events WHERE ${clauses.join(' AND ')} ORDER BY seq ASC LIMIT ?`;
    binds.push(limit);

    const { results } = await db.prepare(sql).bind(...binds).all();
    const events = (results || []).map(formatEventRow);
    const nextSince = events.length ? events[events.length - 1].seq : sinceSeq;

    return json({
      ok: true,
      count: events.length,
      next_since: Number.isFinite(nextSince) ? nextSince : 0,
      events,
      messages: events,
    });
  }

  if (method === 'GET' && path === '/muse/status') {
    const auth = authorizeReader(request, env);
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);
    if (!db) return json({ ok: false, error: 'D1 binding missing' }, 500);
    await ensureHooksSchema(db);

    const stats = await db
      .prepare('SELECT COUNT(*) AS total, COALESCE(MAX(seq), 0) AS latest_seq FROM luno_webhook_events WHERE channel = ?')
      .bind('muse')
      .first();
    const cursor = await db
      .prepare('SELECT last_seq, updated_at FROM luno_webhook_cursors WHERE channel = ?')
      .bind('muse')
      .first();
    return json({
      ok: true,
      total_events: Number(stats?.total || 0),
      latest_seq: Number(stats?.latest_seq || 0),
      cursor_seq: Number(cursor?.last_seq || 0),
      cursor_updated_at: cursor?.updated_at || '',
    });
  }

  if (method === 'POST' && path === '/muse/ack') {
    const auth = authorizeReader(request, env);
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);
    if (!db) return json({ ok: false, error: 'D1 binding missing' }, 500);
    await ensureHooksSchema(db);
    const body = await request.json().catch(() => ({}));
    const sinceSeq = Math.max(0, Number(body?.since_seq ?? body?.seq ?? 0) || 0);
    const updatedAt = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO luno_webhook_cursors (channel, last_seq, updated_at) VALUES ('muse', ?, ?)
         ON CONFLICT(channel) DO UPDATE SET last_seq = MAX(last_seq, excluded.last_seq), updated_at = excluded.updated_at`
      )
      .bind(sinceSeq, updatedAt)
      .run();
    return json({ ok: true, cursor_seq: sinceSeq, updated_at: updatedAt });
  }

  return json({ ok: false, error: 'not found' }, 404);
}

export default {
  async fetch(request, env) {
    return handleHooksRequest(request, env);
  },
};
