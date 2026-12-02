// 상태 배지 데이터(설계서 S6): 워치독(verify-cli-auth.sh, 1시간)이 남긴 CLI 인증·유료 키 점검 결과
// + 지금 VM 지표(CPU·메모리·디스크). 점검 결과가 없으면 "미확인"으로 둔다(가짜 OK 금지).
import { readFileSync, existsSync, statfsSync } from 'node:fs';
import { loadavg, cpus, totalmem, freemem } from 'node:os';
import { join, delimiter } from 'node:path';

export const CLI_NAMES = ['claude', 'gemini', 'codex', 'muse'];

export function readWatchdog(stateDir) {
  const file = join(stateDir, 'health.json');
  if (!existsSync(file)) return null;
  try {
    const lines = readFileSync(file, 'utf8').trim().split('\n');
    return JSON.parse(lines[lines.length - 1]);
  } catch { return null; }
}

function onPath(bin) {
  return (process.env.PATH || '').split(delimiter).some((d) => d && existsSync(join(d, bin)));
}

export function metrics(workspaceRoot) {
  const cpu = Math.min(100, Math.round((loadavg()[0] / Math.max(1, cpus().length)) * 100));
  const mem = `${Math.round((totalmem() - freemem()) / 1048576)}/${Math.round(totalmem() / 1048576)}`;
  let disk = '?';
  try {
    const s = statfsSync(workspaceRoot);
    const gb = (n) => Math.round((n * s.bsize) / 1073741824);
    disk = `${gb(s.blocks - s.bfree)}G/${gb(s.blocks)}G`;
  } catch { /* not mounted yet */ }
  return { cpu, mem_mb: mem, disk };
}

export function healthNow({ stateDir, workspaceRoot, engines = CLI_NAMES }) {
  const w = readWatchdog(stateDir);
  const out = { ...metrics(workspaceRoot), hermes: onPath('hermes') ? 'INSTALLED' : 'MISSING' };
  const off = (c) => !engines.includes(c);
  if (!w) return { ...out, ok: 0, total: engines.length, paid_keys: -1, at: '', ...Object.fromEntries(CLI_NAMES.map((c) => [c, off(c) ? 'OFF' : 'UNCHECKED'])) };
  const st = Object.fromEntries(CLI_NAMES.map((c) => [c, off(c) ? 'OFF' : w[c] === 'OAUTH_OK' ? 'OAUTH_OK' : 'FAIL']));
  return { ...out, ok: CLI_NAMES.filter((c) => st[c] === 'OAUTH_OK').length, total: engines.length, paid_keys: Number(w.paid_keys), at: String(w.at || ''), ...st };
}

export const loggedIn = (h) => CLI_NAMES.filter((c) => h[c] === 'OAUTH_OK');
