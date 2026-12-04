// 엔진 실행 공통부: 0원 가드 → CLI별 인자 → 프로세스 시작. 중단 핸들을 돌려준다.
// 같은 CLI 동시 실행 1개는 queue/cli-queue.mjs 가 보장한다(여기서는 한 번 실행만).
import { start } from '../proc.mjs';
import { cleanEnv, assertArgs, assertNoPaidKeys } from './zero-cost-guard.mjs';
import { claude } from './claude.mjs';
import { gemini } from './gemini.mjs';
import { codex } from './codex.mjs';
import { muse } from './muse.mjs';

export const ENGINES = { claude, gemini, codex, muse };
export const ENGINE_NAMES = Object.keys(ENGINES);

// opts: { mode: 'edit'|'text', cwd, timeoutMs, onProgress(label), maxModelSteps }
// Returns { handle: { stop }, done: Promise<{ ok, text, error, code, timedOut, stopped, ms }> }.
export function launch(engineName, prompt, opts) {
  const engine = ENGINES[engineName];
  if (!engine) throw new Error(`unknown engine: ${engineName}`);
  assertNoPaidKeys(process.env);
  const scratch = engine.scratch ? engine.scratch(prompt) : null;
  const args = assertArgs(engineName, engine.argv(prompt, { ...opts, scratch }));
  const env = cleanEnv(process.env, engine.extraEnv(), engine.approvedEnv ? engine.approvedEnv() : {});
  const t0 = Date.now();
  const proc = start(engine.file, args, {
    cwd: opts.mode === 'text' && scratch && scratch.empty ? scratch.empty : opts.cwd,
    env, timeoutMs: opts.timeoutMs, input: '',
    onLine: (line) => {
      if (!opts.onProgress) return;
      const label = engine.progress(line);
      if (label) opts.onProgress(label);
    },
  });
  const done = proc.promise.then((res) => {
    const parsed = engine.parse(res.stdout, scratch);
    if (scratch && scratch.cleanup) scratch.cleanup();
    const failed = res.code !== 0 || res.timedOut || res.stopped || !!parsed.error;
    const why = res.stopped ? 'stopped' : res.timedOut ? 'timeout' : parsed.error || (res.code !== 0 ? `exit ${res.code}: ${res.stderr.trim().slice(-300)}` : '');
    return { ok: !failed, text: parsed.text, error: failed ? why : '', code: res.code, timedOut: res.timedOut, stopped: res.stopped, ms: Date.now() - t0 };
  });
  return { handle: { stop: proc.stop }, done };
}

export async function runText(engineName, prompt, { cwd = '/tmp', timeoutMs = 360000 } = {}) {
  return launch(engineName, prompt, { mode: 'text', cwd, timeoutMs }).done;
}
