// 프로젝트 폴더별 잠금. 같은 프로젝트에는 작업 1개만 돈다(다른 프로젝트는 동시에).
// 파일(/workspace/locks/<slug>.lock, 내용=pid)로 잡아서 사람이 수동으로 돌리는 스크립트와도 겹치지 않는다.
// 잠금 주인 프로세스가 죽었으면(재부팅 등) 오래된 잠금으로 보고 치운다.
import { openSync, writeSync, closeSync, readFileSync, unlinkSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

function alive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

export function createProjectLocks(lockDir) {
  mkdirSync(lockDir, { recursive: true });
  const held = new Map(); // slug -> owner label (this process)
  const file = (slug) => join(lockDir, `${slug}.lock`);

  function tryAcquire(slug, owner) {
    if (held.has(slug)) return false;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const fd = openSync(file(slug), 'wx', 0o600);
        writeSync(fd, String(process.pid));
        closeSync(fd);
        held.set(slug, owner);
        return true;
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        let pid = 0;
        try { pid = Number(readFileSync(file(slug), 'utf8').trim()); } catch { pid = 0; }
        if (alive(pid) && pid !== process.pid) return false;
        try { unlinkSync(file(slug)); } catch { /* raced */ }
      }
    }
    return false;
  }

  function release(slug) {
    if (!held.has(slug)) return;
    held.delete(slug);
    try { unlinkSync(file(slug)); } catch { /* already gone */ }
  }

  // Waits (polling) until the lock is free. Returns a release function.
  async function acquire(slug, owner, { pollMs = 2000, signal } = {}) {
    while (!tryAcquire(slug, owner)) {
      if (signal && signal.aborted) throw new Error('lock wait aborted');
      await new Promise((r) => setTimeout(r, pollMs));
    }
    return () => release(slug);
  }

  const holder = (slug) => held.get(slug) || '';
  const releaseAll = () => { for (const slug of [...held.keys()]) release(slug); };
  return { tryAcquire, acquire, release, holder, releaseAll };
}
