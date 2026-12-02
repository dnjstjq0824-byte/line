// 자식 프로세스: 항상 shell:false, 출력 상한, 시간 제한, 프로세스 그룹 전체 종료.
// handle.stop() 으로 [⏹ 작업 중단] 버튼이 실행 중인 CLI를 안전하게 끝낸다.
import { spawn } from 'node:child_process';

export function killGroup(pid, signal = 'SIGTERM') {
  if (!pid) return;
  try { process.kill(-pid, signal); } catch { try { process.kill(pid, signal); } catch { /* gone */ } }
}

// Returns { promise, stop }. The promise never rejects:
// { code, stdout, stderr, timedOut, stopped, error }.
export function start(file, args, { cwd, env, timeoutMs = 120000, maxBytes = 4_000_000, input, onLine } = {}) {
  let child;
  let stopped = false;
  let timedOut = false;
  const promise = new Promise((resolve) => {
    try {
      child = spawn(file, args, { cwd, env, shell: false, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (error) {
      resolve({ code: -1, stdout: '', stderr: String(error.message || error), timedOut, stopped, error });
      return;
    }
    let stdout = '';
    let stderr = '';
    let pending = '';
    const timer = setTimeout(() => { timedOut = true; killGroup(child.pid); setTimeout(() => killGroup(child.pid, 'SIGKILL'), 5000); }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      if (stdout.length < maxBytes) stdout += chunk;
      if (!onLine) return;
      pending += chunk;
      let at;
      while ((at = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, at);
        pending = pending.slice(at + 1);
        try { onLine(line); } catch { /* a bad line never kills the run */ }
      }
    });
    child.stderr.on('data', (chunk) => { if (stderr.length < maxBytes) stderr += chunk; });
    child.stdin.on('error', () => {});
    if (input !== undefined) child.stdin.end(input); else child.stdin.end();
    let done = false;
    const finish = (code, error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (onLine && pending) { try { onLine(pending); } catch { /* ignore */ } }
      resolve({ code: code ?? -1, stdout, stderr, timedOut, stopped, error });
    };
    child.on('error', (error) => finish(-1, error));
    child.on('close', (code) => finish(code));
  });
  const stop = () => {
    if (!child || !child.pid) return;
    stopped = true;
    killGroup(child.pid);
    setTimeout(() => killGroup(child.pid, 'SIGKILL'), 5000);
  };
  return { promise, stop };
}

export async function run(file, args, opts) {
  return start(file, args, opts).promise;
}
