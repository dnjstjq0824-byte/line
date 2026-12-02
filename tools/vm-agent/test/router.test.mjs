// 자연어 제어·라우팅·0원 가드·큐·잠금·계획 파싱·카드 (모델 호출 없음).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { controlIntent, stripLeadingMentions } from '../src/router/intent.mjs';
import { routeJob } from '../src/router/route.mjs';
import { formatContext } from '../src/router/context.mjs';
import { cleanEnv, assertArgs, readEnvFile, paidKeysIn } from '../src/executors/zero-cost-guard.mjs';
import { ENGINES } from '../src/executors/index.mjs';
import { createCliQueue } from '../src/queue/cli-queue.mjs';
import { createProjectLocks } from '../src/queue/project-lock.mjs';
import { parsePlan } from '../src/hermes/plan.mjs';
import { doneCard, failedCard } from '../src/tasks/cards.mjs';
import { healthAlerts } from '../src/health/alerts.mjs';

test('natural-language control: short everyday phrases, never long work requests', () => {
  for (const s of ['작업 멈춰', '멈춰', '그만', '중단해줘', 'stop', '/stop']) assert.equal(controlIntent(s), 'stop', s);
  for (const s of ['지금 상태 알려줘', '상태', '진행 상황', '어디까지']) assert.equal(controlIntent(s), 'status', s);
  for (const s of ['깃 동기화해줘', 'git 동기화', '깃 푸시해', '동기화해줘']) assert.equal(controlIntent(s), 'sync', s);
  for (const s of ['뭐 바뀌었어?', '변경 파일 보여줘']) assert.equal(controlIntent(s), 'diff', s);
  for (const s of ['로그인 멈춤 버그 고쳐줘', '상태 표시줄 색을 파란색으로 바꿔줘', '중단 버튼이 안 눌리는 문제 고쳐줘']) assert.equal(controlIntent(s), null, s);
  assert.equal(stripLeadingMentions('@luno_dev @marketing 공통 API 맞춰줘'), '공통 API 맞춰줘');
});

test('routeJob: control, task with engine, stale and slash habits', () => {
  const now = Date.parse('2026-12-02T10:00:00Z');
  const job = (kind, payload) => ({ id: 'j', bot_id: 'b', room_id: 'r', kind, payload: { created_at: '2026-12-02T09:59:00Z', ...payload } });
  assert.deepEqual(routeJob(job('control', { action: 'stop', task_id: 'T-0001', message_id: 'm' }), { now }), { type: 'control', action: 'stop', taskId: 'T-0001', messageId: 'm' });
  const t = routeJob(job('mention', { body: '@luno_dev 로그인 오류 고쳐줘', engine: 'codex', room_kind: 'group', message_id: 'm1' }), { now });
  assert.equal(t.type, 'task'); assert.equal(t.prompt, '로그인 오류 고쳐줘'); assert.equal(t.engine, 'codex'); assert.equal(t.roomKind, 'group');
  assert.equal(routeJob(job('command', { body: '/dev 빌드 고쳐', engine: 'x' }), { now }).prompt, '빌드 고쳐');
  assert.equal(routeJob(job('command', { body: '/dev 빌드 고쳐', engine: 'x' }), { now }).engine, 'auto');
  assert.equal(routeJob(job('command', { body: '@luno_dev 작업 멈춰' }), { now }).action, 'stop');
  assert.equal(routeJob(job('command', { body: 'x', created_at: '2026-12-02T08:00:00Z' }), { now }).reason, 'stale');
  assert.equal(routeJob(job('decision', {}), { now }).type, 'ignore');
});

test('group context keeps the latest lines before the message, labelled', () => {
  const recent = { messages: [
    { id: 'a', sender_id: 'u', sender_name: '대표', sender_kind: 'user', body: 'API 스펙 v2로 가자' },
    { id: 'b', sender_id: 'bot2', sender_name: '마케팅', sender_kind: 'bot', body: '✅ 완료' },
    { id: 'c', sender_id: 'u', sender_name: '대표', sender_kind: 'user', body: '@luno_dev 맞춰줘' },
  ] };
  const out = formatContext(recent, { selfBotId: 'bot1', uptoMessageId: 'c' });
  assert.match(out, /대표: API 스펙 v2로 가자/);
  assert.match(out, /마케팅\(봇\): ✅ 완료/);
  assert.doesNotMatch(out, /맞춰줘/);
});

test('zero-cost guard strips paid keys, refuses them in extras and dangerous flags', () => {
  const env = cleanEnv({ PATH: '/bin', OPENAI_API_KEY: 'x', ANTHROPIC_API_KEY: 'y', META_API_KEY: 'z' }, { CLAUDE_CODE_OAUTH_TOKEN: 't' });
  assert.deepEqual(paidKeysIn(env), []);
  assert.equal(env.CLAUDE_CODE_OAUTH_TOKEN, 't');
  assert.throws(() => cleanEnv({}, { GEMINI_API_KEY: 'k' }), /paid key/);
  assert.throws(() => assertArgs('codex', ['exec', '--dangerously-bypass-approvals-and-sandbox']), /forbidden/);
  assert.throws(() => assertArgs('muse', ['exec', '--yolo']), /forbidden/);
  for (const [name, e] of Object.entries(ENGINES)) {
    const scratch = e.scratch ? e.scratch('p') : null;
    for (const mode of ['edit', 'text']) assert.doesNotThrow(() => assertArgs(name, e.argv('p', { mode, cwd: '/w', scratch })), `${name} ${mode}`);
    if (scratch && scratch.cleanup) scratch.cleanup();
  }
  const dir = mkdtempSync(join(tmpdir(), 'zc-'));
  try {
    const f = join(dir, 'x.env');
    require_write(f, 'OPENAI_API_KEY=sk-1\n');
    assert.throws(() => readEnvFile(f), /paid key/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
import { writeFileSync as require_write } from 'node:fs';

test('cli queue runs one job per CLI at a time, different CLIs in parallel', async () => {
  const q = createCliQueue();
  const log = [];
  const job = (name, ms) => async () => { log.push(`+${name}`); await new Promise((r) => setTimeout(r, ms)); log.push(`-${name}`); };
  await Promise.all([q.run('claude', job('c1', 30)), q.run('claude', job('c2', 5)), q.run('codex', job('x1', 5))]);
  assert.ok(log.indexOf('-c1') < log.indexOf('+c2'), 'claude jobs serialized');
  assert.ok(log.indexOf('+x1') < log.indexOf('-c1'), 'codex ran alongside');
  assert.equal(q.size(), 0);
});

test('project lock: one holder, stale lock from a dead pid is reclaimed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lk-'));
  try {
    const a = createProjectLocks(dir);
    assert.equal(a.tryAcquire('luno_dev', 'T-1'), true);
    assert.equal(a.tryAcquire('luno_dev', 'T-2'), false);
    a.release('luno_dev');
    require_write(join(dir, 'shop.lock'), '999999');
    assert.equal(a.tryAcquire('shop', 'T-3'), true, 'dead pid lock reclaimed');
    const ctl = { aborted: false };
    const waiting = a.acquire('shop', 'T-4', { pollMs: 10, signal: ctl });
    ctl.aborted = true;
    await assert.rejects(waiting, /aborted/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('plan parsing accepts only a logged-in engine and an instruction', () => {
  assert.deepEqual(parsePlan('계획:\n{"engine":"codex","instruction":"테스트 고쳐","checks":"npm test"}', ['claude', 'codex']),
    { engine: 'codex', instruction: '테스트 고쳐', checks: 'npm test' });
  assert.equal(parsePlan('{"engine":"gemini","instruction":"x"}', ['claude']), null);
  assert.equal(parsePlan('no json', ['claude']), null);
});

test('cards carry the right buttons and mask secrets', () => {
  const task = { id: 'T-0007', engine: 'auto', prompt: 'x' };
  const done = doneCard(task, { engine: 'claude', ms: 61000, changed: true, commit: 'abc1234', files: [{ path: 'a.js', added: 3, deleted: 1 }], pushed: true, text: 'token=cf-bot-1234567890abcdef 사용', branch: 'agent/luno_dev/claude/20261202-x' });
  assert.deepEqual(done.agent.actions, ['diff', 'sync']);
  assert.doesNotMatch(done.body, /cf-bot-1234567890abcdef/);
  assert.match(done.body, /1분 1초/);
  assert.deepEqual(failedCard(task, { error: 'x' }).agent.actions, []);
});

test('health alerts fire once on expiry and once on recovery', () => {
  const ok = { at: '1', paid_keys: 0, claude: 'OAUTH_OK', gemini: 'OAUTH_OK', codex: 'OAUTH_OK', muse: 'OAUTH_OK' };
  const bad = { ...ok, gemini: 'FAIL' };
  assert.equal(healthAlerts(ok, ok).length, 0);
  assert.match(healthAlerts(ok, bad)[0], /\[재인증 필요\] Gemini/);
  assert.equal(healthAlerts(bad, bad).length, 0);
  assert.match(healthAlerts(bad, ok)[0], /복구/);
  assert.match(healthAlerts(ok, { ...ok, paid_keys: 2 })[0], /유료 API 키 2건/);
});
