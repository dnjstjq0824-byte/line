// Claude Code 헤드리스(-p). 구독 토큰(CLAUDE_CODE_OAUTH_TOKEN)만 쓴다.
// edit: 작업 폴더 안 수정 자동 허용 + Linux 샌드박스(bubblewrap) 안의 셸만 자동 허용.
// text: 도구 없이 답만(헤르메스 어댑터·계획용).
import { join } from 'node:path';
import { CONFIG_DIR } from '../config.mjs';
import { readEnvFile } from './zero-cost-guard.mjs';

const SANDBOX_SETTINGS = JSON.stringify({
  sandbox: { enabled: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false },
  permissions: { deny: ['Read(./.env)', 'Read(./.env.*)', 'Read(**/.env)', 'Read(**/.env.*)'] },
});

export const claude = {
  name: 'claude',
  file: 'claude',
  extraEnv: () => readEnvFile(join(CONFIG_DIR, 'claude.env')),
  argv(prompt, { mode }) {
    if (mode === 'text') return ['-p', prompt, '--output-format', 'json', '--tools', ''];
    return ['-p', prompt, '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits', '--settings', SANDBOX_SETTINGS];
  },
  // json: one object with .result; stream-json: the last {type:"result"} line.
  parse(stdout) {
    const lines = stdout.trim().split('\n').filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        const o = JSON.parse(lines[i]);
        if (o && o.type === 'result') return { text: String(o.result || ''), error: o.is_error ? String(o.subtype || 'error') : '' };
      } catch { /* not json */ }
    }
    return { text: stdout.trim().slice(-4000), error: 'no result event' };
  },
  progress(line) {
    try {
      const o = JSON.parse(line);
      if (o.type !== 'assistant' || !o.message || !Array.isArray(o.message.content)) return '';
      const tool = o.message.content.find((c) => c.type === 'tool_use');
      return tool ? `${tool.name}` : '';
    } catch { return ''; }
  },
};
