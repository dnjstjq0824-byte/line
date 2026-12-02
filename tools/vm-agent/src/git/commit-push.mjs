// 변경 검사 → 커밋 → agent/… 브랜치 푸시 → (gh 가 있으면) PR 생성.
// main 직접 푸시·강제 푸시는 코드 경로 자체가 없다(설계서 5-1).
import { git } from './worktree.mjs';
import { checkDiff } from './guards.mjs';
import { run } from '../proc.mjs';

export async function diffAgainst(wt, base) {
  const numstat = await git(wt, ['diff', '--numstat', `${base}...HEAD`]);
  const files = numstat.out ? numstat.out.split('\n').filter(Boolean).map((line) => {
    const [a, d, ...rest] = line.split('\t');
    return { path: rest.join('\t'), added: a === '-' ? 0 : Number(a), deleted: d === '-' ? 0 : Number(d), binary: a === '-' };
  }) : [];
  const full = await git(wt, ['diff', `${base}...HEAD`]);
  const addedText = full.out.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).join('\n');
  return { files, addedText, patch: full.out };
}

// Returns { changed:false } | { changed:true, ok:false, violations } | { changed:true, ok:true, commit, files, pushed, prUrl, note }
export async function commitAndPush({ wt, base, branch, message, forbiddenPaths = [], push = true }) {
  if (!branch.startsWith('agent/')) throw new Error(`refusing to commit outside agent/* (${branch})`);
  await git(wt, ['add', '-A', '--', '.', ':(exclude)node_modules', ':(exclude)**/node_modules']);
  const staged = await git(wt, ['diff', '--cached', '--name-only']);
  if (!staged.out) return { changed: false };
  const commit = await git(wt, ['-c', 'user.name=LUNO Agent', '-c', 'user.email=agent@lunotalk.invalid', 'commit', '-m', message]);
  if (!commit.ok) return { changed: true, ok: false, violations: [`커밋 실패: ${(commit.err || commit.out).slice(0, 200)}`] };
  const diff = await diffAgainst(wt, base);
  const check = checkDiff({ files: diff.files, addedText: diff.addedText, forbiddenPaths });
  const sha = (await git(wt, ['rev-parse', '--short', 'HEAD'])).out;
  if (check.violations.length) return { changed: true, ok: false, violations: check.violations, commit: sha, files: diff.files };
  if (!push) return { changed: true, ok: true, commit: sha, files: diff.files, pushed: false, note: '푸시 안 함(설정)' };
  const remote = await git(wt, ['remote']);
  if (!remote.out.split('\n').includes('origin')) return { changed: true, ok: true, commit: sha, files: diff.files, pushed: false, note: 'origin 원격 없음' };
  const pushed = await git(wt, ['push', '--quiet', '-u', 'origin', `HEAD:refs/heads/${branch}`]);
  if (!pushed.ok) return { changed: true, ok: true, commit: sha, files: diff.files, pushed: false, note: `푸시 실패: ${pushed.err.slice(0, 200)}` };
  const prUrl = await openPr({ wt, branch, base: base.replace(/^origin\//, ''), title: message.split('\n')[0] });
  return { changed: true, ok: true, commit: sha, files: diff.files, pushed: true, prUrl };
}

async function openPr({ wt, branch, base, title }) {
  const env = { ...process.env, GH_PROMPT_DISABLED: '1' };
  const existing = await run('gh', ['pr', 'view', branch, '--json', 'url', '-q', '.url'], { cwd: wt, env, timeoutMs: 60000 });
  if (existing.code === 0 && existing.stdout.trim().startsWith('https://')) return existing.stdout.trim();
  const res = await run('gh', ['pr', 'create', '--head', branch, '--base', base, '--title', title.slice(0, 120),
    '--body', 'LUNO 프로젝트 봇이 만든 작업 브랜치입니다. 병합은 사람이 확인 후 진행합니다.'], { cwd: wt, env, timeoutMs: 60000 });
  const url = (res.stdout.match(/https:\/\/github\.com\/\S+\/pull\/\d+/) || [])[0];
  return url || '';
}
