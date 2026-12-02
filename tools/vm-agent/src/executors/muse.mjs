// Muse Code 헤드리스(muse exec). Meta 계정 로그인만 쓰고 META_API_KEY 는 절대 없다.
// 지시문은 파일로만 넘긴다(명령줄에 채팅 문장이 들어가지 않게). 샌드박스는 항상 켠다.
import { writeFileSync, rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export const muse = {
  name: 'muse',
  file: 'muse',
  extraEnv: () => ({}),
  scratch(prompt) {
    const dir = mkdtempSync(join(tmpdir(), 'muse-'));
    const promptFile = join(dir, 'prompt.txt');
    writeFileSync(promptFile, prompt, { mode: 0o600 });
    return { promptFile, empty: dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
  },
  argv(_prompt, { mode, cwd, scratch, maxModelSteps = 150 }) {
    return ['exec', '--json', '--prompt-file', scratch.promptFile,
      '--workspace', mode === 'text' ? scratch.empty : cwd,
      '--approval-mode', 'never', '--approval-judge', 'on', '--sandbox-network', 'proxy-only',
      '--disable-request-user-input', '--max-model-steps', String(mode === 'text' ? 10 : maxModelSteps),
      '--session-id', randomUUID()];
  },
  // Events are { payload_type, payload } (measured on 1.4.20, tools/pc-agent/src/muse.mjs):
  // run.output.delta { text }, run.terminal.<completed|failed> { text, reason }.
  parse(stdout) {
    let text = '';
    let error = '';
    let deltas = '';
    for (const line of stdout.split('\n')) {
      try {
        const o = JSON.parse(line);
        const type = String(o.payload_type || '');
        const p = o.payload || {};
        if (type === 'run.output.delta' && typeof p.text === 'string') deltas += p.text;
        if (type.startsWith('run.terminal.')) {
          if (typeof p.text === 'string' && p.text) text = p.text;
          if (!type.endsWith('completed')) error = p.reason ? String(typeof p.reason === 'string' ? p.reason : JSON.stringify(p.reason)) : type;
        }
      } catch { /* skip */ }
    }
    text = text || deltas;
    return text ? { text, error } : { text: stdout.trim().slice(-4000), error: error || 'no terminal event' };
  },
  progress(line) {
    try {
      return String(JSON.parse(line).payload_type || '') === 'task.lifecycle.started' ? 'step' : '';
    } catch { return ''; }
  },
};
