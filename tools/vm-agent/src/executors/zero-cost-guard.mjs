// 0원 원칙(설계서 2-3): 종량제 API 키는 자식 환경에서 지우고, 원래 환경에 있으면 실행을 거부한다.
// 샌드박스·승인을 끄는 위험 옵션도 여기서 막는다(모델이 아니라 러너가 지킨다).
import { readFileSync, existsSync } from 'node:fs';

export const PAID_KEYS = [
  'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'META_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY',
  'GOOGLE_GENAI_USE_VERTEXAI', 'GOOGLE_CLOUD_PROJECT', 'OPENROUTER_API_KEY', 'ANTHROPIC_BASE_URL', 'OPENAI_BASE_URL',
  'CODEX_API_KEY', 'AZURE_OPENAI_API_KEY', 'MUSE_API_KEY',
];

const FORBIDDEN_ARGS = {
  claude: ['--dangerously-skip-permissions', 'bypassPermissions', '--allow-dangerously-skip-permissions'],
  gemini: ['--yolo', '-y', 'yolo'],
  codex: ['--dangerously-bypass-approvals-and-sandbox', 'danger-full-access', '--full-auto'],
  muse: ['--yolo', '--disable-sandbox', '--disable-approval', '--allow-workspace-switch', '--trust-workspace', '--api-key-stdin'],
};

export function paidKeysIn(env) {
  return PAID_KEYS.filter((k) => env[k] !== undefined && env[k] !== '');
}

// Child env: the runner's env minus every paid key, plus extras (e.g. the
// Claude subscription token). A paid key in extras is a hard error.
// approved: the one metered key the PO approved for this engine (readApprovedKey), added last.
export function cleanEnv(base = process.env, extras = {}, approved = {}) {
  const leaked = paidKeysIn(extras);
  if (leaked.length) throw new Error(`zero-cost-guard: paid key in extras: ${leaked.join(', ')}`);
  const env = { ...base, ...extras };
  for (const k of PAID_KEYS) delete env[k];
  delete env.NODE_TEST_CONTEXT;
  return { ...env, ...approved };
}

// PO-approved metered keys (2026-12-04: Gemini on the GCP credit, because Google ended
// personal-account login for Gemini CLI). Only these engine/key pairs can ever pass.
export const APPROVED_KEYS = { gemini: 'GEMINI_API_KEY' };

// The key file holds one KEY=VALUE line; its existence is the opt-in. Anything else in it is refused.
export function readApprovedKey(engine, file) {
  const name = APPROVED_KEYS[engine];
  if (!name || !existsSync(file)) return {};
  const lines = readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean);
  const m = lines.length === 1 && lines[0].match(/^([A-Z_][A-Z0-9_]*)=(\S+)$/);
  if (!m || m[1] !== name) throw new Error(`zero-cost-guard: ${file} must hold exactly one ${name}=… line`);
  return { [name]: m[2] };
}

// The runner refuses to start an engine while its own env holds a paid key
// (someone set one in a unit file or shell profile): fix the host, not the run.
export function assertNoPaidKeys(env = process.env) {
  const found = paidKeysIn(env);
  if (found.length) throw new Error(`zero-cost-guard: paid API key present in runner env: ${found.join(', ')}`);
}

export function assertArgs(engine, args) {
  const bad = FORBIDDEN_ARGS[engine] || [];
  for (const a of args) {
    if (bad.includes(a)) throw new Error(`zero-cost-guard: forbidden ${engine} flag: ${a}`);
  }
  return args;
}

// KEY=VALUE lines from a 600 env file (claude.env). Paid keys are refused.
export function readEnvFile(file) {
  if (!existsSync(file)) return {};
  const out = {};
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  if (paidKeysIn(out).length) throw new Error(`zero-cost-guard: paid key in ${file}`);
  return out;
}
