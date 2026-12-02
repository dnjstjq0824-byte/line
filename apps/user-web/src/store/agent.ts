// GCP 원격 개발(설계서 docs/GCP_LUNO_HERMES_BLUEPRINT.md) 웹 상태:
// 프로젝트 봇 목록·VM 상태(GET agent/status, 30초), 방별 엔진 칩 선택, @멘션 선택 기록.
// 허용목록에 없는 사용자는 enabled=false 라 아무 UI도 나오지 않는다.
import { computed, ref } from 'vue'
import { api } from './session'

export type Engine = 'auto' | 'claude' | 'gemini' | 'codex' | 'muse'
export const CLI_NAMES = ['claude', 'gemini', 'codex', 'muse'] as const

export interface AgentProject { slug: string; bot_id: string; handle: string; display_name: string; status: string; git_repo?: string }
export interface AgentHost {
  id: string; online: boolean; last_seen_at: string | null; queue: number
  health: Record<string, string | number>
}

const enabled = ref(false)
const projects = ref<AgentProject[]>([])
const hosts = ref<AgentHost[]>([])
let timer: ReturnType<typeof setInterval> | null = null
let loading: Promise<void> | null = null

export async function refreshAgent(): Promise<void> {
  if (loading) return loading
  loading = (async () => {
    try {
      const s = await api<{ enabled: boolean; projects: AgentProject[]; hosts: AgentHost[] }>('/api/v1/agent/status')
      enabled.value = !!s.enabled && (s.projects || []).length > 0
      projects.value = s.projects || []
      hosts.value = s.hosts || []
    } catch { /* keep the last known state; the badge shows offline by age */ }
  })().finally(() => { loading = null })
  return loading
}

export function startAgentPolling(): void {
  if (timer) return
  void refreshAgent()
  timer = setInterval(() => { void refreshAgent() }, 30000)
}
export function stopAgentPolling(): void { if (timer) { clearInterval(timer); timer = null } }

export const agentEnabled = computed(() => enabled.value)
export const agentProjects = computed(() => projects.value)
export const projectByBot = (id: string) => projects.value.find((p) => p.bot_id === id) || null
export const isProjectBot = (id: string) => !!projectByBot(id)
export const roomProjects = (memberIds: string[]) => projects.value.filter((p) => memberIds.includes(p.bot_id))

// Badge: green "OK n/total", red "re-login" when a CLI in use failed or paid keys were found, grey when
// the VM is silent. CLIs the VM does not use report OFF: not counted, no row, no engine chip.
export const agentHealth = computed(() => {
  const h = hosts.value.find((x) => x.online) || hosts.value[0] || null
  const health = h ? h.health : {}
  const active = CLI_NAMES.filter((c) => health[c] !== 'OFF')
  const ok = active.filter((c) => health[c] === 'OAUTH_OK').length
  const paid = Number(health.paid_keys ?? -1)
  const level = !h || !h.online ? 'offline' : active.length > 0 && ok === active.length && paid === 0 ? 'ok' : 'reauth'
  return { host: h, health, ok, total: active.length, active, paid, level }
})
export const activeEngines = computed<Engine[]>(() => ['auto', ...agentHealth.value.active])

// Engine chip per room (remembered in this browser).
const ENGINE_KEY = 'luno.agent.engine'
const engines = ref<Record<string, Engine>>(JSON.parse(localStorage.getItem(ENGINE_KEY) || '{}'))
export const engineFor = (roomId: string): Engine => {
  const e = engines.value[roomId] || 'auto'
  return activeEngines.value.includes(e) ? e : 'auto'
}
export function setEngine(roomId: string, e: Engine): void {
  engines.value = { ...engines.value, [roomId]: e }
  localStorage.setItem(ENGINE_KEY, JSON.stringify(engines.value))
}

// @mentions picked from the popup, in pick order. Only those still written
// in the text when sending are kept (deleting "@handle" un-mentions).
const picked = new Map<string, string[]>()
export function pickMention(roomId: string, botId: string): void {
  const list = picked.get(roomId) || []
  if (!list.includes(botId)) picked.set(roomId, [...list, botId])
}
export function takeMentions(roomId: string, body: string): string[] {
  const list = picked.get(roomId) || []
  picked.delete(roomId)
  return list.filter((id) => { const p = projectByBot(id); return !!p && body.includes(`@${p.handle}`) })
}

export async function pressAgentAction(roomId: string, messageId: string, action: string): Promise<void> {
  await api(`/api/v1/conversations/${roomId}/agent-actions`, 'POST', { message_id: messageId, action })
}
