// 작업 1건: 프로젝트 잠금 → (auto면 헤르메스 계획) → worktree → CLI 실행 → 테스트(실패 시 1회 수정)
// → 금지 경로·비밀값 검사 → 커밋 → agent/… 푸시·PR → 완료 말풍선([변경 파일 보기][Git 동기화]).
import { branchName, createWorktree, discardWorktree, git } from '../git/worktree.mjs';
import { commitAndPush } from '../git/commit-push.mjs';
import { planTask } from '../hermes/plan.mjs';
import { taskPrompt } from './prompt.mjs';
import { execOnce, runTests } from './exec.mjs';
import { queuedCard, runningCard, doneCard, failedCard, ENGINE_LABEL } from './cards.mjs';

export async function runTask(ctx, task) {
  const project = ctx.project(task.slug);
  const ctl = { aborted: false, handle: null, cwd: '' };
  ctx.running.set(task.id, ctl);
  const t0 = Date.now();
  let engine = task.engine;
  let branch = '';
  let release = null;
  const fail = async (error, extra = {}) => {
    ctx.tasks.update(task.id, { state: ctl.aborted ? 'stopped' : 'failed', error, finishedAt: new Date().toISOString() });
    if (!ctl.aborted) await ctx.say(task, failedCard(task, { engine, error, ms: Date.now() - t0, branch, ...extra }));
  };
  try {
    if (!project) return await fail(`프로젝트 ${task.slug} 가 레지스트리에 없습니다`);
    if (ctx.locks.holder(task.slug)) await ctx.say(task, queuedCard(task, '같은 프로젝트의 앞 작업이 끝나면 시작합니다'));
    // Planning takes ~30s: say so at once instead of leaving the room silent.
    else if (engine === 'auto') await ctx.say(task, queuedCard(task, '헤르메스가 맡을 엔진을 고르는 중입니다'));
    release = await ctx.locks.acquire(task.slug, task.id, { signal: ctl });
    const blocked = ctx.blocked();
    if (blocked) return await fail(blocked);
    const engines = ctx.loggedIn();
    let plan = null;
    if (engine === 'auto') {
      plan = await planTask({ project, request: task.prompt, context: task.context, engines, planner: ctx.cfg.planner,
        timeoutMs: ctx.cfg.timeoutsMin.plan * 60000, withCli: ctx.withCli });
      if (!plan.ok) return await fail(plan.error);
      engine = plan.engine;
    } else if (!ctx.cfg.engines.includes(engine)) {
      return await fail(`이 작업 서버는 ${ENGINE_LABEL[engine]}를 쓰지 않습니다. 자동 또는 ${ctx.cfg.engines.map((e) => ENGINE_LABEL[e]).join('·')} 칩을 고르세요`);
    } else if (!engines.includes(engine)) {
      return await fail(`${ENGINE_LABEL[engine]} 로그인이 필요합니다(상단 상태 배지 → 재인증 안내)`);
    }
    if (ctl.aborted) return await fail('중단됨');
    branch = branchName({ slug: task.slug, engine, prompt: task.prompt, taskId: task.id });
    const wt = await createWorktree({ repo: project.repoPath, mainBranch: project.main_branch, worktreeRoot: ctx.cfg.worktreeRoot, taskId: task.id, branch });
    branch = wt.branch;
    ctl.cwd = wt.path;
    ctx.tasks.update(task.id, { state: 'running', engine, branch, wt: wt.path, base: wt.base, via: plan ? plan.via : '' });
    await ctx.say(task, runningCard(task, { engine, via: plan && plan.via, branch }));
    const base = { project, request: task.prompt, plan, context: task.context, readOnly: task.readOnly };
    let exec = await execOnce(ctx, ctl, task, engine, taskPrompt(base), { readOnly: task.readOnly });
    if (ctl.aborted || exec.stopped) return await fail('중단됨');
    if (!exec.ok) return await fail(exec.error);
    let tests = task.readOnly ? { ok: true, summary: '' } : await runTests(ctx, project, wt.path);
    if (!tests.ok) {
      exec = await execOnce(ctx, ctl, task, engine, taskPrompt({ ...base, testFailure: tests.failure }));
      if (ctl.aborted || exec.stopped) return await fail('중단됨');
      tests = await runTests(ctx, project, wt.path);
    }
    if (task.readOnly) { await git(wt.path, ['checkout', '--', '.']); await git(wt.path, ['clean', '-fdq', '-e', 'node_modules']); }
    const c = await commitAndPush({ wt: wt.path, base: wt.base, branch, forbiddenPaths: project.forbidden || [], push: project.push !== false,
      message: `agent(${engine}): ${task.prompt.split('\n')[0].slice(0, 72)}\n\nLUNO ${task.id} · ${task.slug}` });
    if (c.changed && !c.ok) return await fail('안전 검사에 걸려 푸시하지 않았습니다', { violations: c.violations });
    const result = { engine, ms: Date.now() - t0, text: exec.text, branch, changed: c.changed, commit: c.commit || '', files: c.files || [],
      pushed: !!c.pushed, prUrl: c.prUrl || '', note: c.note || '', tests: tests.summary ? (tests.ok ? tests.summary : `⚠️ ${tests.summary}`) : '' };
    if (!c.changed) await discardWorktree({ repo: project.repoPath, path: wt.path, branch }).catch(() => {});
    ctx.tasks.update(task.id, { state: 'done', commit: result.commit, files: result.files, prUrl: result.prUrl, pushed: result.pushed,
      ...(c.changed ? {} : { wt: '' }), finishedAt: new Date().toISOString() });
    await ctx.say(task, doneCard(task, result));
  } catch (err) {
    await fail(String((err && err.message) || err));
  } finally {
    if (release) release();
    ctx.running.delete(task.id);
  }
}
