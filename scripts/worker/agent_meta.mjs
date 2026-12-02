// GCP 원격 개발(설계서 docs/GCP_LUNO_HERMES_BLUEPRINT.md): 프로젝트 봇 메타데이터 규칙.
// 순수 함수만 둔다. D1 키 이름도 여기서 한 곳에 정한다.
export const ENGINES = ['auto', 'claude', 'gemini', 'codex', 'muse'];
export const AGENT_ACTIONS = ['stop', 'diff', 'sync', 'status'];
export const AGENT_STATES = ['running', 'done', 'failed', 'info'];
export const PROJECT_STATUSES = ['idle', 'running', 'error', 'archived'];
export const SLUG_RE = /^[a-z0-9_.]{3,20}$/;

export const keys = {
  project: (slug) => `agentproj:${slug}`,
  bot: (botId) => `agentbot:${botId}`,
  health: (hostId) => `agenthealth:${hostId}`,
};

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// Human message metadata: the engine chip. Anything else means "auto".
export function cleanEngine(v) {
  return ENGINES.includes(v) ? v : 'auto';
}

// Bot message metadata.agent: task card state and the buttons under it.
// Unknown fields are dropped; a link must be https.
export function cleanAgentMeta(v) {
  if (!v || typeof v !== 'object') return null;
  const out = {
    task_id: str(v.task_id, 40),
    state: AGENT_STATES.includes(v.state) ? v.state : 'info',
    engine: ENGINES.includes(v.engine) ? v.engine : '',
    actions: Array.isArray(v.actions) ? [...new Set(v.actions.filter((a) => AGENT_ACTIONS.includes(a)))] : [],
  };
  const commit = str(v.commit, 40);
  if (/^[0-9a-f]{7,40}$/.test(commit)) out.commit = commit;
  const branch = str(v.branch, 120);
  if (branch && /^[\w./-]+$/.test(branch)) out.branch = branch;
  const pr = str(v.pr_url, 300);
  if (/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(pr)) out.pr_url = pr;
  if (Array.isArray(v.files)) out.files = v.files.filter((f) => typeof f === 'string').map((f) => f.slice(0, 200)).slice(0, 50);
  return out;
}

// One registry entry from the VM's projects.registry.json.
export function cleanProject(p) {
  if (!p || typeof p !== 'object') return null;
  const slug = str(p.slug, 20).toLowerCase();
  if (!SLUG_RE.test(slug)) return null;
  const handle = str(p.handle || slug, 20).toLowerCase();
  if (!SLUG_RE.test(handle)) return null;
  return {
    slug, handle,
    display_name: str(p.display_name, 40) || slug,
    workspace_path: str(p.workspace_path, 200),
    git_repo: str(p.git_repo, 200).replace(/\/\/[^@/]+@/, '//'),
    status: PROJECT_STATUSES.includes(p.status) ? p.status : 'idle',
  };
}

export function parseJson(text, fallback = null) {
  try { return JSON.parse(text); } catch { return fallback; }
}
