// 헤르메스 어댑터: 실제 HTTP(127.0.0.1)로 OpenAI 호환 요청 → CLI 실행 함수 → 응답 형식.
// CLI 실행 함수는 주입(runner)한다: 여기서 확인하는 것은 HTTP·형식·잠금이지 모델이 아니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAdapter } from '../src/hermes-adapter/server.mjs';
import { toPrompt, pickEngine } from '../src/hermes-adapter/completions.mjs';

test('prompt + engine selection', () => {
  assert.equal(toPrompt([{ role: 'system', content: 'S' }, { role: 'user', content: [{ type: 'text', text: 'U' }] }]), '[system]\nS\n\n[user]\nU');
  assert.equal(pickEngine('cli/gemini'), 'gemini');
  assert.equal(pickEngine('gpt-4o', 'claude'), 'claude');
});

test('chat completions over loopback, plain and streamed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'adp-'));
  const calls = [];
  const runner = async (engine, prompt) => { calls.push({ engine, prompt }); return { ok: true, text: `{"engine":"codex","instruction":"go"}` }; };
  const server = createAdapter({ lockDir: dir, planner: 'claude', engines: ['claude', 'gemini', 'codex', 'muse'], timeoutsMin: { plan: 1 } }, { runner });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/v1`;
  try {
    const models = await (await fetch(`${base}/models`)).json();
    assert.deepEqual(models.data.map((m) => m.id), ['claude', 'gemini', 'codex', 'muse']);
    const res = await fetch(`${base}/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'claude', messages: [{ role: 'user', content: 'plan' }] }) });
    const body = await res.json();
    assert.equal(body.choices[0].message.content, '{"engine":"codex","instruction":"go"}');
    assert.equal(calls[0].engine, 'claude');
    const sse = await (await fetch(`${base}/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'gemini', stream: true, messages: [{ role: 'user', content: 'x' }] }) })).text();
    assert.match(sse, /chat\.completion\.chunk/);
    assert.match(sse, /data: \[DONE\]/);
    assert.equal(calls[1].engine, 'gemini');
    const bad = await fetch(`${base}/chat/completions`, { method: 'POST', body: 'nope' });
    assert.equal(bad.status, 400);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
