// 프로젝트 봇이 방에 보내는 말풍선 문구 + 버튼(metadata.agent). 모든 문구는 비밀값을 가린다.
import { mask } from '../git/guards.mjs';

export const ENGINE_LABEL = { auto: '자동(헤르메스)', claude: 'Claude', gemini: 'Gemini', codex: 'Codex', muse: 'Muse' };
const label = (e) => ENGINE_LABEL[e] || e;

export function duration(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}초` : `${Math.floor(s / 60)}분 ${s % 60}초`;
}

const clip = (t, n) => { const s = String(t || '').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };

function fileLines(files, max = 8) {
  const list = (files || []).slice(0, max).map((f) => `- ${f.path} (+${f.added} −${f.deleted})`);
  if ((files || []).length > max) list.push(`- 외 ${files.length - max}개`);
  return list.join('\n');
}

export function queuedCard(task, why) {
  return { body: mask(`⏳ [${task.id}] 접수 — ${why}\n요청: ${clip(task.prompt, 200)}`),
    agent: { task_id: task.id, state: 'running', engine: task.engine, actions: ['stop'] } };
}

export function runningCard(task, { engine, via, branch }) {
  const plan = via ? `\n계획: ${via}` : '';
  return { body: mask(`🛠 [${task.id}] 작업 시작 — ${label(engine)}${plan}\n요청: ${clip(task.prompt, 200)}\n브랜치: ${branch}`),
    agent: { task_id: task.id, state: 'running', engine, actions: ['stop'], branch } };
}

export function progressCard(task, { engine, elapsedMs, steps }) {
  return { body: mask(`… [${task.id}] 진행 중 ${duration(elapsedMs)} (${label(engine)}) ${steps.slice(-6).join(' · ')}`),
    agent: { task_id: task.id, state: 'running', engine, actions: ['stop'] } };
}

export function doneCard(task, r) {
  const head = r.changed
    ? `✅ [${task.id}] 완료 (${duration(r.ms)}, ${label(r.engine)})\n커밋 ${r.commit} · 파일 ${r.files.length}개${r.pushed ? ' · 푸시됨' : ` · ${r.note || '푸시 안 됨'}`}\n${fileLines(r.files)}`
    : `ℹ️ [${task.id}] 끝 — 코드 변경 없음 (${duration(r.ms)}, ${label(r.engine)})`;
  const tests = r.tests ? `\n테스트: ${r.tests}` : '';
  const pr = r.prUrl ? `\nPR: ${r.prUrl}` : '';
  const answer = r.text ? `\n\n${clip(r.text, 1500)}` : '';
  return { body: mask(head + tests + pr + answer),
    agent: { task_id: task.id, state: 'done', engine: r.engine, actions: r.changed ? ['diff', 'sync'] : [],
      ...(r.commit ? { commit: r.commit } : {}), ...(r.branch && r.changed ? { branch: r.branch } : {}),
      ...(r.prUrl ? { pr_url: r.prUrl } : {}), files: (r.files || []).map((f) => f.path) } };
}

export function failedCard(task, { engine, error, ms, violations, branch }) {
  const why = violations && violations.length ? violations.map((v) => `- ${v}`).join('\n') : clip(error, 600);
  return { body: mask(`❌ [${task.id}] 실패 (${duration(ms || 0)}, ${label(engine || task.engine)})\n${why}`),
    agent: { task_id: task.id, state: 'failed', engine: engine || task.engine, actions: branch ? ['diff'] : [], ...(branch ? { branch } : {}) } };
}

export function infoCard(text, task) {
  return { body: mask(text), agent: task ? { task_id: task.id, state: 'info', engine: task.engine, actions: [] } : null };
}
