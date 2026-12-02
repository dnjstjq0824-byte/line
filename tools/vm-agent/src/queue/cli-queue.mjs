// CLI별 동시 실행 1개(Concurrency=1) 직렬 큐. 같은 구독 세션 파일을 두 프로세스가
// 동시에 갱신하는 일(자격 파일 손상)과 레이트 리밋을 막는다. 다른 CLI끼리는 동시에 돈다.
export function createCliQueue() {
  const tails = new Map();   // engine -> promise of the last queued job
  const waiting = new Map(); // engine -> number of jobs not yet finished

  function size(engine) {
    if (engine) return waiting.get(engine) || 0;
    let n = 0;
    for (const v of waiting.values()) n += v;
    return n;
  }

  // fn: async () => result. Resolves/rejects with fn's outcome, in order.
  function run(engine, fn) {
    const prev = tails.get(engine) || Promise.resolve();
    waiting.set(engine, size(engine) + 1);
    const job = prev.catch(() => {}).then(fn);
    const settle = () => {
      waiting.set(engine, Math.max(0, size(engine) - 1));
      if (tails.get(engine) === tail) tails.delete(engine);
    };
    const tail = job.then(settle, settle);
    tails.set(engine, tail);
    return job;
  }

  return { run, size };
}
