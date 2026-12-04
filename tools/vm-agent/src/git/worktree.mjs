// 작업마다 새 worktree + 전용 브랜치 agent/<slug>/<engine>/<YYYYMMDD>-<요약>.
// 항상 원격 main 최신에서 시작한다(PC에서 main을 고쳐도 충돌하지 않게, 설계서 5-1).
import { existsSync, mkdirSync, symlinkSync, readdirSync, lstatSync, unlinkSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../proc.mjs';

export async function git(cwd, args, timeoutMs = 180000) {
  const res = await run('git', args, { cwd, timeoutMs, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  return { ok: res.code === 0, out: res.stdout.trim(), err: res.stderr.trim() };
}

export function summarySlug(prompt, fallback) {
  const words = String(prompt || '').toLowerCase().match(/[a-z0-9]+/g) || [];
  const slug = words.slice(0, 5).join('-').slice(0, 30).replace(/-+$/, '');
  return slug.length >= 3 ? slug : String(fallback).toLowerCase();
}

export function branchName({ slug, engine, prompt, taskId, when = new Date() }) {
  const day = when.toISOString().slice(0, 10).replace(/-/g, '');
  return `agent/${slug}/${engine}/${day}-${summarySlug(prompt, taskId)}`;
}

// Base ref: origin/<main> after a fetch when the repo has a remote, else <main>.
export async function baseRef(repo, mainBranch) {
  const remote = await git(repo, ['remote']);
  if (remote.out.split('\n').includes('origin')) {
    await git(repo, ['fetch', '--quiet', 'origin', mainBranch]);
    const has = await git(repo, ['rev-parse', '--verify', '--quiet', `origin/${mainBranch}`]);
    if (has.ok) return `origin/${mainBranch}`;
  }
  return mainBranch;
}

// node_modules of the main checkout are shared by symlink (no reinstall per task).
function linkModules(repo, wt) {
  const dirs = ['node_modules'];
  const apps = join(repo, 'apps');
  if (existsSync(apps)) for (const n of readdirSync(apps)) dirs.push(join('apps', n, 'node_modules'));
  for (const d of dirs) {
    const src = join(repo, d);
    const link = join(wt, d);
    if (existsSync(src) && !existsSync(link) && existsSync(join(link, '..'))) {
      try { symlinkSync(src, link, 'dir'); } catch { /* the test run will say so */ }
    }
  }
}

export async function createWorktree({ repo, mainBranch, worktreeRoot, taskId, branch }) {
  mkdirSync(worktreeRoot, { recursive: true });
  const path = join(worktreeRoot, taskId);
  if (existsSync(path)) await removeWorktree({ repo, path });
  const base = await baseRef(repo, mainBranch);
  // The same request twice on one day gives the same name: keep the first branch, suffix the task id.
  const taken = async (b) => (await git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${b}`])).ok
    || (await git(repo, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${b}`])).ok;
  if (await taken(branch)) branch = `${branch}-${String(taskId).toLowerCase()}`;
  const added = await git(repo, ['worktree', 'add', '-b', branch, path, base]);
  if (!added.ok) throw new Error(`worktree 생성 실패: ${added.err.slice(0, 300)}`);
  linkModules(repo, path);
  return { path, branch, base };
}

export async function removeWorktree({ repo, path }) {
  // Unlink shared node_modules first so nothing is deleted through a link.
  for (const d of ['node_modules', ...(existsSync(join(path, 'apps')) ? readdirSync(join(path, 'apps')).map((n) => join('apps', n, 'node_modules')) : [])]) {
    try { if (lstatSync(join(path, d)).isSymbolicLink()) unlinkSync(join(path, d)); } catch { /* none */ }
  }
  const res = await git(repo, ['worktree', 'remove', '--force', path]);
  if (!res.ok && existsSync(path)) rmSync(path, { recursive: true, force: true });
  await git(repo, ['worktree', 'prune']);
}

// A task that changed nothing has no diff or sync to offer: drop its checkout and local branch
// so worktrees do not pile up on the VM disk (one full checkout per chat message otherwise).
export async function discardWorktree({ repo, path, branch }) {
  await removeWorktree({ repo, path });
  if (branch && branch.startsWith('agent/')) await git(repo, ['branch', '-D', branch]);
}
