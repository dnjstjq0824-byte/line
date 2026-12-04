// 실제 git: 로컬 bare 저장소를 origin 으로 두고 worktree → 커밋 → agent/ 푸시 → 금지 경로 차단 → 동기화.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git, branchName, createWorktree, removeWorktree, discardWorktree } from '../src/git/worktree.mjs';
import { commitAndPush } from '../src/git/commit-push.mjs';
import { syncTaskBranch } from '../src/git/sync.mjs';
import { scanRegistry, slugFromDir } from '../src/registry/scan.mjs';

const ID = ['-c', 'user.name=t', '-c', 'user.email=t@t'];

async function world() {
  const root = mkdtempSync(join(tmpdir(), 'vmgit-'));
  const origin = join(root, 'origin.git');
  const repo = join(root, 'projects', 'line');
  mkdirSync(join(root, 'projects'), { recursive: true });
  await git(root, ['init', '--bare', '-b', 'main', origin]);
  await git(root, ['clone', '--quiet', origin, repo]);
  writeFileSync(join(repo, 'app.js'), 'export const v = 1;\n');
  await git(repo, ['add', '.']);
  await git(repo, [...ID, 'commit', '-m', 'init']);
  await git(repo, ['push', '--quiet', 'origin', 'HEAD:main']);
  return { root, origin, repo, wtRoot: join(root, 'worktrees') };
}

test('branch name: agent/<slug>/<engine>/<date>-<summary>', () => {
  const when = new Date('2026-12-02T01:00:00Z');
  assert.equal(branchName({ slug: 'luno_dev', engine: 'claude', prompt: 'Fix login button', taskId: 'T-0001', when }), 'agent/luno_dev/claude/20261202-fix-login-button');
  assert.equal(branchName({ slug: 'luno_dev', engine: 'codex', prompt: '로그인 오류 고쳐줘', taskId: 'T-0002', when }), 'agent/luno_dev/codex/20261202-t-0002');
  assert.equal(slugFromDir('all-on-one_travel_app'), 'all_on_one_travel_ap');
  assert.equal(slugFromDir('op.gg'), 'op.gg');
});

test('worktree from origin/main, commit, push to agent/ branch only; forbidden path blocks the push', async () => {
  const w = await world();
  try {
    const branch = 'agent/luno_dev/claude/20261202-v2';
    const wt = await createWorktree({ repo: w.repo, mainBranch: 'main', worktreeRoot: w.wtRoot, taskId: 'T-0001', branch });
    assert.equal(wt.base, 'origin/main');
    writeFileSync(join(wt.path, 'app.js'), 'export const v = 2;\n');
    const c = await commitAndPush({ wt: wt.path, base: wt.base, branch, message: 'agent(claude): v2' });
    assert.equal(c.ok, true); assert.equal(c.pushed, true);
    assert.deepEqual(c.files.map((f) => f.path), ['app.js']);
    const remote = await git(w.repo, ['ls-remote', '--heads', 'origin']);
    assert.match(remote.out, /refs\/heads\/agent\/luno_dev\/claude\/20261202-v2/);
    const mainSha = (await git(w.repo, ['ls-remote', 'origin', 'refs/heads/main'])).out.split('\t')[0];
    assert.equal(mainSha, (await git(w.repo, ['rev-parse', 'main'])).out, 'main untouched');
    await assert.rejects(commitAndPush({ wt: wt.path, base: wt.base, branch: 'main', message: 'x' }), /refusing/);

    const b2 = 'agent/luno_dev/codex/20261202-env';
    const wt2 = await createWorktree({ repo: w.repo, mainBranch: 'main', worktreeRoot: w.wtRoot, taskId: 'T-0002', branch: b2 });
    writeFileSync(join(wt2.path, '.env'), 'X=1\n');
    const blocked = await commitAndPush({ wt: wt2.path, base: wt2.base, branch: b2, message: 'env' });
    assert.equal(blocked.ok, false);
    assert.match(blocked.violations.join(), /금지 경로 변경: \.env/);
    assert.doesNotMatch((await git(w.repo, ['ls-remote', '--heads', 'origin'])).out, /20261202-env/, 'not pushed');

    // main moves on the PC side; the sync button merges it into the agent branch (no force push).
    writeFileSync(join(w.repo, 'readme.md'), 'pc edit\n');
    await git(w.repo, ['add', '.']); await git(w.repo, [...ID, 'commit', '-m', 'pc']); await git(w.repo, ['push', '--quiet', 'origin', 'HEAD:main']);
    const s = await syncTaskBranch({ wt: wt.path, branch, mainBranch: 'main' });
    assert.equal(s.ok, true); assert.equal(s.merged, true);
    await removeWorktree({ repo: w.repo, path: wt.path });
    await removeWorktree({ repo: w.repo, path: wt2.path });
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});

test('registry scan adds new folders, archives missing ones, strips credentials from the remote', async () => {
  const w = await world();
  try {
    await git(w.repo, ['remote', 'set-url', 'origin', 'https://user:ghp_secret@github.com/a/line.git']);
    mkdirSync(join(w.root, 'projects', 'Shop App'));
    const registryPath = join(w.root, 'projects.registry.json');
    writeFileSync(registryPath, JSON.stringify({ projects: [{ slug: 'gone', dir: 'gone', status: 'idle' },
      { slug: 'line', dir: 'line', status: 'idle' }, { slug: 'line_auto', dir: 'line', status: 'archived', duplicate_of: 'line' }] }));
    const list = await scanRegistry({ registryPath, projectsRoot: join(w.root, 'projects') });
    const bySlug = Object.fromEntries(list.map((p) => [p.slug, p]));
    assert.equal(bySlug.gone.status, 'archived');
    assert.equal(bySlug.line_auto.status, 'archived', 'a duplicate stays archived although its folder exists');
    assert.equal(bySlug.line.git_repo, 'https://github.com/a/line.git');
    assert.equal(bySlug.shop_app.display_name, 'Shop App');
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});

test('a no-change task leaves no worktree or local agent branch behind', async () => {
  const w = await world();
  try {
    const branch = 'agent/line/muse/20261204-t-0009';
    const wt = await createWorktree({ repo: w.repo, mainBranch: 'main', worktreeRoot: w.wtRoot, taskId: 'T-0009', branch });
    await discardWorktree({ repo: w.repo, path: wt.path, branch });
    assert.equal((await git(w.repo, ['branch', '--list', branch])).out, '');
    assert.ok(!(await git(w.repo, ['worktree', 'list'])).out.includes('T-0009'));
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});

test('the same request twice on one day gets a second branch instead of failing', async () => {
  const w = await world();
  try {
    const branch = 'agent/line/muse/20261204-readme-luno';
    const a = await createWorktree({ repo: w.repo, mainBranch: 'main', worktreeRoot: w.wtRoot, taskId: 'T-0002', branch });
    const b = await createWorktree({ repo: w.repo, mainBranch: 'main', worktreeRoot: w.wtRoot, taskId: 'T-0003', branch });
    assert.equal(a.branch, branch);
    assert.equal(b.branch, `${branch}-t-0003`);
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});
