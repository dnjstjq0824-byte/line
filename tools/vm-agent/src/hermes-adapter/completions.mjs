// OpenAI 호환 형식 ↔ 구독 CLI 텍스트 호출 변환(헤르메스 어댑터, 설계서 2-2).
// 도구 호출(tools)은 지원하지 않는다: 헤르메스는 여기서 텍스트 답만 받는다(계획 전용).
export const MODELS = ['claude', 'gemini', 'codex', 'muse'];

function contentText(c) {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('');
  return '';
}

export function toPrompt(messages) {
  const list = Array.isArray(messages) ? messages : [];
  return list.map((m) => {
    const role = ['system', 'user', 'assistant', 'tool'].includes(m && m.role) ? m.role : 'user';
    return `[${role}]\n${contentText(m && m.content)}`;
  }).join('\n\n').slice(-200000);
}

// "claude", "cli/claude", "gemini-…": first known CLI name in the model id, else the default.
export function pickEngine(model, fallback = 'claude') {
  const id = String(model || '').toLowerCase();
  return MODELS.find((m) => id.includes(m)) || fallback;
}

export function completion(model, text) {
  const now = Math.floor(Date.now() / 1000);
  return {
    id: `chatcmpl-local-${now}-${Math.random().toString(36).slice(2, 8)}`,
    object: 'chat.completion', created: now, model,
    choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
  };
}

// Streaming clients get the whole answer as one delta (the CLI is not token-streamed here).
export function sseChunks(model, text) {
  const base = completion(model, text);
  const chunk = (delta, finish) => JSON.stringify({ id: base.id, object: 'chat.completion.chunk', created: base.created, model,
    choices: [{ index: 0, delta, finish_reason: finish }] });
  return [`data: ${chunk({ role: 'assistant', content: text }, null)}\n\n`, `data: ${chunk({}, 'stop')}\n\n`, 'data: [DONE]\n\n'];
}
