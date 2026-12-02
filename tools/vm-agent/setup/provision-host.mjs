// PC에서 PO가 한 번 실행(실서버에 쓰므로 대표가 직접): VM 러너용 "호스트" 봇과 호스트 토큰을 만든다.
//   node tools/vm-agent/setup/provision-host.mjs            → 봇 luno_host 발급 + 30일 호스트 토큰 → 파일로 저장
//   node tools/vm-agent/setup/provision-host.mjs --reuse <botId>   이미 만든 호스트 봇에 새 토큰만
// 관리자 로그인은 PC 러너가 쓰던 %USERPROFILE%\.luno-agent\owner-login.json 을 그대로 쓴다.
// 토큰은 화면에 찍지 않고 %USERPROFILE%\.luno-agent\vm-host-token 에만 쓴다 → deploy-vm-agent.ps1 이 VM으로 옮긴다.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
const BASE = opt('base', 'https://luno-messenger.dnjstjqppk.workers.dev/api/v1').replace(/\/$/, '');
const dir = process.env.LUNO_AGENT_HOME || join(homedir(), '.luno-agent');
const ownerFile = join(dir, 'owner-login.json');
const tokenFile = join(dir, 'vm-host-token');
const stateFile = join(dir, 'vm-host.json');

async function api(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(`${BASE}/${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
}
function must(res, what, ...ok) {
  if (!ok.includes(res.status)) throw new Error(`${what} failed: HTTP ${res.status} ${JSON.stringify(res.data || {}).slice(0, 300)}`);
  return res.data;
}

async function loginAdmin() {
  if (!existsSync(ownerFile)) throw new Error(`${ownerFile} 없음 — PC 러너 provision(go-live)을 먼저 하세요`);
  const owner = JSON.parse(readFileSync(ownerFile, 'utf8'));
  const attempt = (consent) => api('auth/login', { method: 'POST', body: { email: owner.email, password: owner.password, ...(consent ? { consent } : {}) } });
  let res = await attempt();
  if (res.status === 403 && res.data && res.data.code === 'CONSENT_STALE' && res.data.current) {
    res = await attempt({ terms: res.data.current.terms, privacy: res.data.current.privacy });
  }
  return must(res, 'admin login', 200).access_token;
}

async function main() {
  const token = await loginAdmin();
  const prior = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : {};
  let botId = opt('reuse', prior.botId || '');
  if (!botId) {
    const bot = must(await api('admin/bots', { method: 'POST', token, body: { display_name: 'LUNO 작업 서버', handle: opt('handle', 'luno_host') } }), 'host bot issue', 201);
    botId = bot.id;
    console.log(`호스트 봇 발급: @${bot.handle} (${botId})`);
  }
  const minted = must(await api(`admin/bots/${botId}/tokens`, { method: 'POST', token, body: { ops: ['host'], ttl_sec: 2592000 } }), 'host token', 201);
  writeFileSync(tokenFile, minted.token + '\n', { mode: 0o600 });
  writeFileSync(stateFile, JSON.stringify({ botId, tokenId: minted.id, expiresAt: minted.expires_at, base: BASE }, null, 2));
  const allow = must(await api('admin/llm/allowlist', { token }), 'allowlist read', 200);
  console.log(`호스트 토큰 저장: ${tokenFile} (만료 ${new Date(minted.expires_at).toISOString().slice(0, 10)}, VM이 7일마다 스스로 갱신)`);
  console.log(`허용된 사람 계정: ${(allow.users || []).length}명 — 이 계정들에 프로젝트 봇 1:1방이 자동으로 생깁니다`);
  console.log('다음: powershell -File scripts\\deploy-vm-agent.ps1');
}

main().catch((err) => { console.error(String(err.message || err)); process.exit(1); });
