// [🔄 Git 동기화] 버튼: 작업 브랜치에 최신 main을 merge(재작성 없음 → 강제 푸시 불필요) 후 푸시.
// 충돌이면 되돌리고 충돌 파일 목록만 보고한다. 프로젝트에 진행 중 작업이 없으면 main 최신화만 한다.
import { existsSync } from 'node:fs';
import { git } from './worktree.mjs';

export async function syncTaskBranch({ wt, branch, mainBranch }) {
  if (!wt || !existsSync(wt)) return { ok: false, reason: '작업 폴더가 없습니다(이미 정리됨)' };
  if (!branch.startsWith('agent/')) return { ok: false, reason: 'agent/ 브랜치만 동기화합니다' };
  const fetched = await git(wt, ['fetch', '--quiet', 'origin']);
  if (!fetched.ok) return { ok: false, reason: `fetch 실패: ${fetched.err.slice(0, 200)}` };
  const merge = await git(wt, ['-c', 'user.name=LUNO Agent', '-c', 'user.email=agent@lunotalk.invalid', 'merge', '--no-edit', `origin/${mainBranch}`]);
  if (!merge.ok) {
    const conflicts = (await git(wt, ['diff', '--name-only', '--diff-filter=U'])).out.split('\n').filter(Boolean);
    await git(wt, ['merge', '--abort']);
    return { ok: false, reason: 'main과 충돌', conflicts };
  }
  const pushed = await git(wt, ['push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`]);
  if (!pushed.ok) return { ok: false, reason: `푸시 실패: ${pushed.err.slice(0, 200)}` };
  const sha = (await git(wt, ['rev-parse', '--short', 'HEAD'])).out;
  return { ok: true, commit: sha, merged: !/Already up to date/i.test(merge.out) };
}

// No task branch: bring the project's main checkout up to date (fast-forward only).
export async function syncMain({ repo, mainBranch }) {
  const status = await git(repo, ['status', '--porcelain']);
  if (status.out) return { ok: false, reason: '프로젝트 폴더에 커밋 안 된 변경이 있음' };
  const pulled = await git(repo, ['pull', '--ff-only', '--quiet', 'origin', mainBranch]);
  if (!pulled.ok) return { ok: false, reason: `pull 실패: ${pulled.err.slice(0, 200)}` };
  const sha = (await git(repo, ['rev-parse', '--short', 'HEAD'])).out;
  return { ok: true, commit: sha, merged: false, main: true };
}
