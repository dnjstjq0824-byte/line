// 제어: [⏹ 작업 중단] [📄 변경 파일 보기] [🔄 Git 동기화] 버튼과 "멈춰/상태/깃 동기화" 자연어.
import { diffAgainst } from '../git/commit-push.mjs';
import { syncTaskBranch, syncMain } from '../git/sync.mjs';
import { mask } from '../git/guards.mjs';
import { duration, ENGINE_LABEL } from './cards.mjs';

function pickTask(ctx, slug, taskId, states) {
  if (taskId) { const t = ctx.tasks.get(taskId); return t && t.slug === slug ? t : null; }
  const list = ctx.tasks.forProject(slug).filter((t) => !states || states.includes(t.state));
  return list.at(-1) || null;
}

async function stop(ctx, slug, taskId) {
  const targets = taskId ? [ctx.tasks.get(taskId)].filter(Boolean) : ctx.tasks.active(slug);
  const hit = targets.filter((t) => t.slug === slug && ctx.running.has(t.id));
  if (!hit.length) return '⏹ 지금 진행 중인 작업이 없습니다.';
  for (const t of hit) {
    const ctl = ctx.running.get(t.id);
    ctl.aborted = true;
    if (ctl.handle) ctl.handle.stop();
    ctx.tasks.update(t.id, { state: 'stopped', finishedAt: new Date().toISOString() });
  }
  return `⏹ 중단했습니다: ${hit.map((t) => t.id).join(', ')}\n실행 중인 CLI를 종료했고, 끝나는 즉시 프로젝트 잠금이 풀립니다.`;
}

function status(ctx, slug) {
  const active = ctx.tasks.active(slug);
  const last = ctx.tasks.last(slug);
  const h = ctx.healthNow();
  const lines = [`📊 ${ctx.project(slug)?.display_name || slug} 상태`];
  if (!active.length) lines.push('- 진행 중: 없음');
  for (const t of active) lines.push(`- ${t.id} ${t.state === 'running' ? '진행 중' : '대기'} · ${ENGINE_LABEL[t.engine] || t.engine} · ${duration(Date.now() - Date.parse(t.createdAt))} · ${t.prompt.slice(0, 60)}`);
  if (last) lines.push(`- 최근: ${last.id} ${last.state}${last.commit ? ` · 커밋 ${last.commit}` : ''}${last.error ? ` · ${last.error.slice(0, 80)}` : ''}`);
  lines.push(`- CLI: ${['claude', 'gemini', 'codex', 'muse'].map((e) => `${ENGINE_LABEL[e]} ${h[e] === 'OAUTH_OK' ? '🟢' : '🔴'}`).join(' · ')}`);
  lines.push(`- VM: CPU ${h.cpu ?? '?'}% · 메모리 ${h.mem_mb ?? '?'}MB · 디스크 ${h.disk ?? '?'} · 유료 API 키 ${h.paid_keys ?? '?'}건`);
  return lines.join('\n');
}

async function diff(ctx, slug, taskId) {
  const t = pickTask(ctx, slug, taskId, ['done', 'failed', 'stopped']);
  if (!t || !t.wt || !t.base) return '📄 볼 수 있는 작업 결과가 없습니다.';
  const d = await diffAgainst(t.wt, t.base).catch(() => null);
  if (!d) return `📄 ${t.id} 작업 폴더가 정리되어 diff를 볼 수 없습니다. 브랜치: ${t.branch}`;
  const files = d.files.map((f) => `- ${f.path} (+${f.added} −${f.deleted})`).join('\n') || '(변경 없음)';
  const patch = d.patch.length > 2500 ? d.patch.slice(0, 2500) + '\n… (이하 생략, 전체는 PR에서)' : d.patch;
  return mask(`📄 ${t.id} 변경 파일 (${t.branch})\n${files}\n\n${patch}`);
}

async function sync(ctx, slug, taskId) {
  const project = ctx.project(slug);
  const t = pickTask(ctx, slug, taskId, ['done']);
  const r = t && t.wt ? await syncTaskBranch({ wt: t.wt, branch: t.branch, mainBranch: project.main_branch })
    : await syncMain({ repo: project.repoPath, mainBranch: project.main_branch });
  if (!r.ok) return `🔄 동기화 못 함: ${r.reason}${r.conflicts && r.conflicts.length ? `\n충돌 파일:\n${r.conflicts.map((f) => `- ${f}`).join('\n')}` : ''}`;
  if (r.main) return `🔄 ${slug} main 최신화 완료 (${r.commit})`;
  return `🔄 ${t.id} 브랜치 동기화 완료 (${r.commit})${r.merged ? ' — 최신 main을 합쳤습니다' : ' — 이미 최신'}\n브랜치: ${t.branch}`;
}

export async function handleControl(ctx, slug, { action, taskId }) {
  if (action === 'stop') return stop(ctx, slug, taskId);
  if (action === 'status') return status(ctx, slug);
  if (action === 'diff') return diff(ctx, slug, taskId);
  if (action === 'sync') return sync(ctx, slug, taskId);
  return `알 수 없는 제어: ${action}`;
}
