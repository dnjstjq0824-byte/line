// 작업 기록: <stateDir>/tasks/<T-0001>.json. 재시작해도 [변경 파일 보기]·[Git 동기화]가 이어진다.
import { mkdirSync, readFileSync, writeFileSync, readdirSync, renameSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export function createTaskStore(stateDir) {
  const dir = join(stateDir, 'tasks');
  mkdirSync(dir, { recursive: true });
  const seqFile = join(stateDir, 'seq');
  const cache = new Map();

  function nextId() {
    let n = 0;
    try { n = Number(readFileSync(seqFile, 'utf8').trim()) || 0; } catch { n = 0; }
    n += 1;
    writeFileSync(seqFile, String(n));
    return `T-${String(n).padStart(4, '0')}`;
  }

  function save(task) {
    const file = join(dir, `${task.id}.json`);
    writeFileSync(file + '.tmp', JSON.stringify(task, null, 2));
    renameSync(file + '.tmp', file);
    cache.set(task.id, task);
    return task;
  }

  function create(fields) {
    return save({ id: nextId(), state: 'queued', createdAt: new Date().toISOString(), ...fields });
  }

  function get(id) {
    if (cache.has(id)) return cache.get(id);
    const file = join(dir, `${id}.json`);
    if (!existsSync(file)) return null;
    try { const t = JSON.parse(readFileSync(file, 'utf8')); cache.set(id, t); return t; } catch { return null; }
  }

  function update(id, patch) {
    const t = get(id);
    return t ? save({ ...t, ...patch }) : null;
  }

  function all() {
    return readdirSync(dir).filter((f) => /^T-\d+\.json$/.test(f)).map((f) => get(f.slice(0, -5))).filter(Boolean)
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  }

  const forProject = (slug) => all().filter((t) => t.slug === slug);
  const active = (slug) => forProject(slug).filter((t) => t.state === 'queued' || t.state === 'running');
  const last = (slug) => forProject(slug).filter((t) => t.state !== 'queued' && t.state !== 'running').at(-1) || null;

  // A restart interrupts whatever was running: mark it, never silently resume.
  function markInterrupted() {
    const hit = all().filter((t) => t.state === 'queued' || t.state === 'running');
    for (const t of hit) save({ ...t, state: 'failed', error: '러너 재시작으로 중단됨', finishedAt: new Date().toISOString() });
    return hit;
  }

  return { create, get, update, all, forProject, active, last, markInterrupted };
}
