// Project-to-User Registry(설계서 3-4): /workspace/projects/ 폴더를 훑어 projects.registry.json 을 갱신한다.
// 새 폴더는 자동으로 한 줄 추가(status idle), 사라진 폴더는 archived. 사람이 고친 값(핸들·이름·테스트)은 그대로 둔다.
import { readFileSync, writeFileSync, renameSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { git } from '../git/worktree.mjs';

export function slugFromDir(name) {
  const s = String(name).toLowerCase().replace(/[^a-z0-9_.]+/g, '_').replace(/_+/g, '_').replace(/^[_.]+|[_.]+$/g, '').slice(0, 20);
  return s.length >= 3 ? s : '';
}

export function loadRegistry(path) {
  if (!existsSync(path)) return { projects: [] };
  const reg = JSON.parse(readFileSync(path, 'utf8'));
  return { ...reg, projects: Array.isArray(reg.projects) ? reg.projects : [] };
}

function saveRegistry(path, reg) {
  writeFileSync(path + '.tmp', JSON.stringify(reg, null, 2) + '\n');
  renameSync(path + '.tmp', path);
}

async function detectMain(repo) {
  const head = await git(repo, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
  if (head.ok && head.out.startsWith('origin/')) return head.out.slice('origin/'.length);
  const cur = await git(repo, ['rev-parse', '--abbrev-ref', 'HEAD']);
  return cur.ok && cur.out !== 'HEAD' ? cur.out : 'main';
}

// Returns registry entries with repoPath (absolute) and git_repo (no credentials).
export async function scanRegistry({ registryPath, projectsRoot }) {
  const reg = loadRegistry(registryPath);
  let changed = false;
  const byDir = new Map(reg.projects.map((p) => [p.dir || p.slug, p]));
  const dirs = existsSync(projectsRoot) ? readdirSync(projectsRoot, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => d.name) : [];
  for (const dir of dirs) {
    if (byDir.has(dir)) continue;
    const slug = slugFromDir(dir);
    if (!slug || reg.projects.some((p) => p.slug === slug)) continue;
    const entry = { slug, display_name: dir, dir, main_branch: await detectMain(join(projectsRoot, dir)), status: 'idle', test: [] };
    reg.projects.push(entry);
    byDir.set(dir, entry);
    changed = true;
  }
  for (const p of reg.projects) {
    const there = dirs.includes(p.dir || p.slug);
    if (!there && p.status !== 'archived') { p.status = 'archived'; changed = true; }
    // duplicate_of: another slug owns this folder (sync-projects.sh) — it stays archived even though the folder exists.
    if (there && p.status === 'archived' && !p.duplicate_of) { p.status = 'idle'; changed = true; }
  }
  if (changed) saveRegistry(registryPath, reg);
  const out = [];
  for (const p of reg.projects) {
    const repoPath = join(projectsRoot, p.dir || p.slug);
    const url = p.status === 'archived' ? { ok: false } : await git(repoPath, ['remote', 'get-url', 'origin']);
    out.push({ ...p, main_branch: p.main_branch || 'main', repoPath, workspace_path: repoPath,
      git_repo: url.ok ? url.out.replace(/\/\/[^@/]+@/, '//') : '' });
  }
  return out;
}
