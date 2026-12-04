// VM 러너 설정. 저장소 밖(~/.config/luno-agent)에 두어 모델이 읽지 못하게 한다.
// 잘못된 값이 있으면 시작하지 않는다(fail closed).
import { readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, isAbsolute } from 'node:path';

export const CONFIG_DIR = process.env.LUNO_VM_CONFIG_DIR || join(homedir(), '.config', 'luno-agent');

const DEFAULTS = {
  workspaceRoot: '/workspace',
  registryPath: '/workspace/projects.registry.json',
  stateDir: join(homedir(), '.local', 'state', 'luno-vm-agent'),
  alertSlug: 'luno_dev',
  pollMs: 5000,
  idlePollMs: 5000, // 15s made the first reply feel slow; one tiny claim request every 5s is fine
  staleMinutes: 30,
  registryEveryMin: 10,
  timeoutsMin: { task: 40, text: 6, plan: 8, test: 20 },
  adapterPort: 8787,
  maxModelSteps: 150,
  contextMessages: 30,
};

function need(cond, msg) { if (!cond) throw new Error(`vm-agent config: ${msg}`); }

export function validateConfig(raw) {
  const cfg = { ...DEFAULTS, ...raw, timeoutsMin: { ...DEFAULTS.timeoutsMin, ...(raw.timeoutsMin || {}) } };
  need(/^https:\/\/[^\s]+\/api\/v1$/.test(cfg.baseUrl || '') || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/api\/v1$/.test(cfg.baseUrl || ''),
    'baseUrl must be https://…/api/v1');
  for (const k of ['workspaceRoot', 'registryPath', 'stateDir']) need(isAbsolute(cfg[k]), `${k} must be absolute`);
  // engines: the CLIs this VM uses (e.g. ["muse"] when only Muse is subscribed). The rest are
  // reported as OFF: never run, never counted in the badge, never alerted.
  const ALL = ['claude', 'gemini', 'codex', 'muse'];
  cfg.engines = raw.engines === undefined ? ALL : raw.engines;
  need(Array.isArray(cfg.engines) && cfg.engines.length > 0 && cfg.engines.every((e) => ALL.includes(e))
    && new Set(cfg.engines).size === cfg.engines.length, 'engines must be a non-empty list of claude|gemini|codex|muse');
  cfg.planner = raw.planner || (cfg.engines.includes('claude') ? 'claude' : cfg.engines[0]);
  need(cfg.engines.includes(cfg.planner), 'planner must be one of engines');
  need(Number.isInteger(cfg.adapterPort) && cfg.adapterPort > 1024, 'adapterPort must be > 1024');
  cfg.projectsRoot = join(cfg.workspaceRoot, 'projects');
  cfg.worktreeRoot = join(cfg.workspaceRoot, 'worktrees');
  cfg.lockDir = join(cfg.workspaceRoot, 'locks');
  return cfg;
}

export function loadConfig(dir = CONFIG_DIR) {
  const file = join(dir, 'vm-agent.json');
  need(existsSync(file), `${file} not found (see tools/vm-agent/README.md)`);
  return validateConfig(JSON.parse(readFileSync(file, 'utf8')));
}

// The host token (cf-bot-…) lives in its own 600 file; rotation rewrites it.
export function tokenPath(dir = CONFIG_DIR) { return join(dir, 'host-token'); }

export function loadToken(dir = CONFIG_DIR) {
  const file = tokenPath(dir);
  need(existsSync(file), `${file} not found (run setup/provision-host.mjs on the PC, then copy it)`);
  const token = readFileSync(file, 'utf8').trim();
  need(token.startsWith('cf-bot-'), 'host-token must start with cf-bot-');
  return token;
}
