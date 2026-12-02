// LUNO 호스트 토큰 클라이언트. VM → 서버 바깥 방향 HTTPS만 쓴다(들어오는 포트 없음).
export class LunoError extends Error {
  constructor(status, code, message) {
    super(message || `HTTP ${status}`);
    this.status = status;
    this.code = code || '';
  }
}

export class HostClient {
  constructor({ baseUrl, token, fetchImpl = fetch, timeoutMs = 20000 }) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.token = token;
    this.fetch = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  async request(method, path, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let res;
    try {
      res = await this.fetch(`${this.baseUrl}/${path}`, {
        method,
        headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error) {
      throw new LunoError(0, 'NETWORK', String((error && error.message) || error));
    } finally {
      clearTimeout(timer);
    }
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    if (!res.ok) throw new LunoError(res.status, data && data.code, (data && data.error) || `HTTP ${res.status}`);
    return data;
  }

  registry(projects) { return this.request('POST', 'agent/host/registry', { projects }); }

  async claim(presence) {
    const data = await this.request('POST', 'agent/host/claim', { presence });
    return data && data.job ? data.job : null;
  }

  complete(jobId, status, extra = {}) { return this.request('POST', `agent/host/jobs/${jobId}/complete`, { status, ...extra }); }

  // agent: { task_id, state, engine, actions[], commit?, branch?, pr_url?, files? }
  async post({ botId, roomId, body, replyTo, agent }) {
    const data = await this.request('POST', 'agent/host/post', {
      bot_id: botId, conversation_id: roomId, body, ...(replyTo ? { reply_to: replyTo } : {}), ...(agent ? { agent } : {}),
    });
    return (data && data.id) || '';
  }

  recent(roomId, limit = 30) { return this.request('GET', `agent/host/rooms/${roomId}/messages?limit=${limit}`); }

  rotate() { return this.request('POST', 'agent/host/token/rotate', {}); }
}
