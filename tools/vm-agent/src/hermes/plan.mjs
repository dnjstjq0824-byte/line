// engine=auto: 헤르메스가 계획·엔진 선택을 한다(설계서 2-2). 헤르메스의 모델 호출은
// 127.0.0.1 어댑터 → 구독 CLI 로만 간다. 헤르메스가 없거나 실패하면 그 사실을 숨기지 않고
// 설정된 planner CLI가 같은 계획 질문에 직접 답한다(via 에 실제 경로가 남는다).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../proc.mjs';
import { cleanEnv } from '../executors/zero-cost-guard.mjs';
import { runText } from '../executors/index.mjs';

export function planPrompt({ project, request, context, engines }) {
  return [
    '너는 소프트웨어 작업 오케스트레이터다. 아래 요청을 실행할 코딩 CLI 하나를 고르고, 그 CLI에게 줄 구체적인 지시문을 써라.',
    `쓸 수 있는 CLI: ${engines.join(', ')} (claude=큰 리팩터·설계, codex=정확한 버그 수정·테스트, gemini=넓은 코드 읽기·문서, muse=일반 개발)`,
    `프로젝트: ${project.display_name} (${project.slug})`,
    context ? `\n${context}\n` : '',
    `요청: ${request}`,
    '',
    '출력은 JSON 한 개만: {"engine":"<CLI>","instruction":"<단계별 지시, 한국어>","checks":"<끝나고 확인할 것>"}',
  ].join('\n');
}

export function parsePlan(text, engines) {
  const m = String(text || '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const o = JSON.parse(m[0]);
    if (!engines.includes(o.engine) || typeof o.instruction !== 'string' || !o.instruction.trim()) return null;
    return { engine: o.engine, instruction: o.instruction.trim().slice(0, 4000), checks: String(o.checks || '').slice(0, 1000) };
  } catch { return null; }
}

async function viaHermes(prompt, timeoutMs) {
  const cwd = mkdtempSync(join(tmpdir(), 'hermes-plan-'));
  try {
    const res = await run('hermes', ['-z', prompt], { cwd, env: cleanEnv(process.env), timeoutMs });
    if (res.error && res.error.code === 'ENOENT') return { ok: false, why: '헤르메스 미설치' };
    return res.code === 0 ? { ok: true, text: res.stdout } : { ok: false, why: `헤르메스 실패(exit ${res.code})` };
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}

// engines: CLIs currently logged in. withCli(engine, fn) = CLI lock wrapper.
export async function planTask({ project, request, context, engines, planner, timeoutMs, withCli }) {
  if (!engines.length) return { ok: false, error: '로그인된 CLI가 없습니다(상태 배지 확인)' };
  const prompt = planPrompt({ project, request, context, engines });
  const h = await viaHermes(prompt, timeoutMs);
  const fromHermes = h.ok ? parsePlan(h.text, engines) : null;
  if (fromHermes) return { ok: true, ...fromHermes, via: '헤르메스' };
  const fallback = engines.includes(planner) ? planner : engines[0];
  const direct = await withCli(fallback, () => runText(fallback, prompt, { timeoutMs }));
  const plan = direct.ok ? parsePlan(direct.text, engines) : null;
  const why = h.ok ? '헤르메스 답 형식 오류' : h.why;
  if (plan) return { ok: true, ...plan, via: `${fallback} 직접(${why})` };
  return { ok: true, engine: fallback, instruction: request, checks: '', via: `계획 실패(${why}) → ${fallback}가 요청 그대로 실행` };
}
