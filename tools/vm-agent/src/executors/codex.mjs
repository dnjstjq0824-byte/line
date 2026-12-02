// Codex CLI 헤드리스(codex exec). ChatGPT 계정 로그인(~/.codex/auth.json)만 쓴다.
// edit: workspace-write 샌드박스(작업 폴더 안만 쓰기). text: read-only.
// 마지막 답은 -o 파일로 받는다(이벤트 형식이 바뀌어도 안전).
import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export const codex = {
  name: 'codex',
  file: 'codex',
  extraEnv: () => ({}),
  argv(prompt, { mode, cwd, scratch }) {
    return ['exec', '--json', '--skip-git-repo-check', '--color', 'never',
      '-s', mode === 'text' ? 'read-only' : 'workspace-write', '-C', cwd, '-o', scratch.lastMessage, prompt];
  },
  scratch() {
    const lastMessage = join(tmpdir(), `codex-last-${randomUUID()}.txt`);
    return { lastMessage, cleanup: () => rmSync(lastMessage, { force: true }) };
  },
  parse(stdout, scratch) {
    let text = '';
    try { text = readFileSync(scratch.lastMessage, 'utf8').trim(); } catch { text = ''; }
    let error = '';
    for (const line of stdout.split('\n')) {
      try {
        const o = JSON.parse(line);
        if (o.type === 'error' || o.type === 'turn.failed') error = String((o.error && o.error.message) || o.message || 'error');
      } catch { /* skip */ }
    }
    return text ? { text, error } : { text: stdout.trim().slice(-4000), error: error || 'no final message' };
  },
  progress(line) {
    try {
      const o = JSON.parse(line);
      return o.type === 'item.started' && o.item ? String(o.item.type || '') : '';
    } catch { return ''; }
  },
};
