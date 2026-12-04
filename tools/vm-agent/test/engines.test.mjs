// 이 VM이 쓰는 CLI만(vm-agent.json "engines"): 설정 검증, 상태 배지 집계, 알림, 헤르메스 어댑터 경로.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateConfig } from '../src/config.mjs';
import { healthNow, loggedIn } from '../src/health/health.mjs';
import { healthAlerts } from '../src/health/alerts.mjs';
import { createAdapter } from '../src/hermes-adapter/server.mjs';

const base = { baseUrl: 'https://example.test/api/v1' };

test('engines config: default all four, muse-only picks muse as planner, bad lists refused', () => {
  const all = validateConfig(base);
  assert.deepEqual(all.engines, ['claude', 'gemini', 'codex', 'muse']);
  assert.equal(all.planner, 'claude');
  const muse = validateConfig({ ...base, engines: ['muse'] });
  assert.equal(muse.planner, 'muse');
  assert.throws(() => validateConfig({ ...base, engines: [] }), /engines/);
  assert.throws(() => validateConfig({ ...base, engines: ['gpt'] }), /engines/);
  assert.throws(() => validateConfig({ ...base, engines: ['muse', 'muse'] }), /engines/);
  assert.throws(() => validateConfig({ ...base, engines: ['muse'], planner: 'claude' }), /planner/);
});

test('health: CLIs not in use are OFF, not counted, never alerted', () => {
  const dir = mkdtempSync(join(tmpdir(), 'eng-'));
  try {
    const cfg = { stateDir: dir, workspaceRoot: dir, engines: ['muse'] };
    const before = healthNow(cfg);
    assert.equal(before.total, 1);
    assert.equal(before.muse, 'UNCHECKED');
    assert.equal(before.claude, 'OFF');
    writeFileSync(join(dir, 'health.json'), JSON.stringify({ ok: 1, total: 1, paid_keys: 0, claude: 'OFF', gemini: 'OFF', codex: 'OFF', muse: 'OAUTH_OK', at: 'now' }));
    const h = healthNow(cfg);
    assert.deepEqual([h.ok, h.total, h.claude, h.muse], [1, 1, 'OFF', 'OAUTH_OK']);
    assert.deepEqual(loggedIn(h), ['muse']);
    // A stale report that still says claude FAIL is OFF here: the VM does not use it.
    writeFileSync(join(dir, 'health.json'), JSON.stringify({ ok: 1, paid_keys: 0, claude: 'FAIL', muse: 'OAUTH_OK', at: 'now' }));
    const stale = healthNow(cfg);
    assert.equal(stale.claude, 'OFF');
    assert.deepEqual(healthAlerts(before, stale), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('hermes adapter never runs a CLI the VM does not use', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'eng-adp-'));
  const calls = [];
  const runner = async (engine) => { calls.push(engine); return { ok: true, text: 'ok' }; };
  const server = createAdapter({ lockDir: dir, planner: 'muse', engines: ['muse'], timeoutsMin: { plan: 1 } }, { runner });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const url = `http://127.0.0.1:${server.address().port}/v1/chat/completions`;
    for (const model of ['claude', 'gpt-4o', 'muse']) {
      const res = await fetch(url, { method: 'POST', body: JSON.stringify({ model, messages: [{ role: 'user', content: 'x' }] }) });
      assert.equal(res.status, 200);
    }
    assert.deepEqual(calls, ['muse', 'muse', 'muse']);
  } finally { server.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('approved credit key: only GEMINI_API_KEY for gemini, from its own file, never via extras', async () => {
  const { cleanEnv, readApprovedKey } = await import('../src/executors/zero-cost-guard.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'eng-key-'));
  try {
    const file = join(dir, 'gemini-credit.key');
    assert.deepEqual(readApprovedKey('gemini', file), {}, 'no file: no key');
    writeFileSync(file, 'GEMINI_API_KEY=AIza-test\n');
    const approved = readApprovedKey('gemini', file);
    assert.deepEqual(approved, { GEMINI_API_KEY: 'AIza-test' });
    assert.deepEqual(readApprovedKey('claude', file), {}, 'other engines never get it');
    const env = cleanEnv({ PATH: '/bin', OPENAI_API_KEY: 'x', GEMINI_API_KEY: 'from-runner' }, {}, approved);
    assert.equal(env.GEMINI_API_KEY, 'AIza-test');
    assert.equal(env.OPENAI_API_KEY, undefined);
    assert.equal(cleanEnv({ GEMINI_API_KEY: 'from-runner' }).GEMINI_API_KEY, undefined);
    assert.throws(() => cleanEnv({}, { GEMINI_API_KEY: 'x' }), /paid key in extras/);
    writeFileSync(file, 'OPENAI_API_KEY=sk-x\n');
    assert.throws(() => readApprovedKey('gemini', file), /exactly one GEMINI_API_KEY/);
    writeFileSync(file, 'GEMINI_API_KEY=a\nOPENAI_API_KEY=b\n');
    assert.throws(() => readApprovedKey('gemini', file), /exactly one/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
