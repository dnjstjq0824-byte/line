// 레지스트리 → LUNO 서버: 프로젝트마다 봇 유저 1명(@핸들), PO와 1:1방 자동 생성.
// 서버가 돌려준 slug ↔ bot_id ↔ 방 목록을 상태 폴더에 남긴다(재시작 직후에도 라우팅 가능).
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export async function syncRegistry(client, projects, stateDir, log = () => {}) {
  const payload = projects.map((p) => ({
    slug: p.slug, handle: p.handle || p.slug, display_name: p.display_name || p.slug,
    workspace_path: p.workspace_path, git_repo: p.git_repo, status: p.status || 'idle',
  }));
  const file = join(stateDir, 'registry-map.json');
  if (!payload.length) return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
  const res = await client.registry(payload);
  const list = (res && res.projects) || [];
  for (const r of list) if (r.error) log(`registry: ${r.slug}: ${r.error}`);
  const ok = list.filter((r) => r.bot_id);
  writeFileSync(file, JSON.stringify(ok, null, 2));
  return ok;
}

export function loadRegistryMap(stateDir) {
  const file = join(stateDir, 'registry-map.json');
  try { return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []; } catch { return []; }
}
