// Gemini CLI 헤드리스(-p). Google 계정 OAuth(~/.gemini/oauth_creds.json) 또는 PO가 승인한
// GCP 크레딧 키(~/.config/luno-agent/gemini-credit.key, 이 CLI 프로세스에만 전달).
// edit: auto_edit(파일 수정만 자동 승인, 셸은 거부됨). text: plan(읽기 전용) 모드.
import { join } from 'node:path';
import { CONFIG_DIR } from '../config.mjs';
import { readApprovedKey } from './zero-cost-guard.mjs';

export const gemini = {
  name: 'gemini',
  file: 'gemini',
  extraEnv: () => ({ GEMINI_CLI_NO_RELAUNCH: 'true' }),
  approvedEnv: () => readApprovedKey('gemini', join(CONFIG_DIR, 'gemini-credit.key')),
  argv(prompt, { mode }) {
    // --skip-trust: Gemini CLI 0.72+ refuses untrusted folders in headless mode; the runner picks the folder (worktree/scratch).
    if (mode === 'text') return ['-p', prompt, '-o', 'json', '--approval-mode', 'plan', '--skip-trust'];
    return ['-p', prompt, '-o', 'stream-json', '--approval-mode', 'auto_edit', '--skip-trust'];
  },
  parse(stdout) {
    const trimmed = stdout.trim();
    try {
      const o = JSON.parse(trimmed);
      if (o && typeof o.response === 'string') return { text: o.response, error: o.error ? String(o.error.message || o.error) : '' };
    } catch { /* stream-json below */ }
    let text = '';
    let error = '';
    for (const line of trimmed.split('\n')) {
      try {
        const o = JSON.parse(line);
        if (o.type === 'message' && o.role === 'assistant' && typeof o.content === 'string') text += o.content;
        if (o.type === 'result' && o.status && o.status !== 'success') error = String(o.status);
        if (o.type === 'error') error = String(o.message || 'error');
      } catch { /* skip */ }
    }
    return text ? { text, error } : { text: trimmed.slice(-4000), error: error || 'no response' };
  },
  progress(line) {
    try {
      const o = JSON.parse(line);
      return o.type === 'tool_use' ? String(o.tool_name || 'tool') : '';
    } catch { return ''; }
  },
};
