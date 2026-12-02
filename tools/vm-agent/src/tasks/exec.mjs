// 작업 한 번 실행(CLI 잠금 안에서) + 진행 상황 말풍선 + 프로젝트 테스트 실행.
import { launch } from '../executors/index.mjs';
import { cleanEnv } from '../executors/zero-cost-guard.mjs';
import { run } from '../proc.mjs';
import { progressCard } from './cards.mjs';

const PROGRESS_EVERY_MS = 180 * 1000;

// ctl: { aborted, handle } shared with the stop button.
export async function execOnce(ctx, ctl, task, engine, prompt, { readOnly = false } = {}) {
  return ctx.withCli(engine, async () => {
    if (ctl.aborted) return { ok: false, stopped: true, error: 'stopped', text: '', ms: 0 };
    const steps = [];
    const t0 = Date.now();
    let lastPost = t0;
    const l = launch(engine, prompt, {
      mode: 'edit', cwd: ctl.cwd, timeoutMs: ctx.cfg.timeoutsMin[readOnly ? 'text' : 'task'] * 60000,
      maxModelSteps: ctx.cfg.maxModelSteps, onProgress: (s) => steps.push(s),
    });
    ctl.handle = l.handle;
    const timer = setInterval(() => {
      if (Date.now() - lastPost < PROGRESS_EVERY_MS || !steps.length) return;
      lastPost = Date.now();
      ctx.say(task, progressCard(task, { engine, elapsedMs: Date.now() - t0, steps: steps.splice(0) })).catch(() => {});
    }, 30000);
    try { return await l.done; } finally { clearInterval(timer); ctl.handle = null; }
  });
}

// project.test: [["npm","test"], ...] (argv arrays from the registry, never chat text).
export async function runTests(ctx, project, cwd) {
  const cmds = Array.isArray(project.test) ? project.test.filter((a) => Array.isArray(a) && a.length) : [];
  if (!cmds.length) return { ok: true, summary: '' };
  for (const argv of cmds) {
    const res = await run(argv[0], argv.slice(1), { cwd, env: cleanEnv(process.env), timeoutMs: ctx.cfg.timeoutsMin.test * 60000 });
    if (res.code !== 0) {
      const tail = (res.stdout + '\n' + res.stderr).trim().split('\n').slice(-40).join('\n');
      return { ok: false, summary: `실패: ${argv.join(' ')}${res.timedOut ? ' (시간 초과)' : ''}`, failure: tail.slice(-3000) };
    }
  }
  return { ok: true, summary: `통과 (${cmds.map((a) => a.join(' ')).join(', ')})` };
}
