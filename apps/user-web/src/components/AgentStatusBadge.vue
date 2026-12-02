<script setup lang="ts">
// 채팅방 상단 신호등 배지(설계서 3-3): 🟢 정상 n/(쓰는 CLI 수) / 🔴 재인증 필요 / ⚪ VM 꺼짐.
// 누르면 VM CPU·메모리·디스크, CLI 4개 로그인 상태, 유료 API 키 점검 결과를 보여 준다.
import { computed, ref } from 'vue'
import { t } from '../store/session'
import { agentHealth, refreshAgent } from '../store/agent'
import { vDialog } from '../directives/dialog'

const open = ref(false)
const h = agentHealth
const NAME: Record<string, string> = { claude: 'Claude', gemini: 'Gemini', codex: 'Codex', muse: 'Muse' }
const dot = computed(() => (h.value.level === 'ok' ? '🟢' : h.value.level === 'reauth' ? '🔴' : '⚪'))
const text = computed(() => (h.value.level === 'ok'
  ? t('agentBadgeOk').replace('{ok}', String(h.value.ok)).replace('{total}', String(h.value.total))
  : h.value.level === 'reauth' ? t('agentBadgeReauth') : t('agentBadgeOffline')))
const cliState = (c: string) => {
  const v = h.value.health[c]
  return v === 'OAUTH_OK' ? `🟢 ${t('agentLoggedIn')}` : v === 'FAIL' ? `🔴 ${t('agentBadgeReauth')}` : `⚪ ${t('agentUnchecked')}`
}
const paid = computed(() => (h.value.paid < 0 ? t('agentUnchecked') : t('agentPaidKeysCount').replace('{n}', String(h.value.paid))))
const seen = computed(() => {
  const at = h.value.host && h.value.host.last_seen_at ? new Date(h.value.host.last_seen_at) : null
  return at ? at.toLocaleString() : '—'
})
function toggle() { open.value = !open.value; if (open.value) void refreshAgent() }
</script>

<template>
  <button type="button" class="agent-badge" :class="h.level" :aria-label="text" @click="toggle">{{ dot }} {{ text }}</button>
  <div v-if="open" class="modal-backdrop" v-dialog="() => (open = false)" @click.self="open = false">
    <div class="standard-modal-box agent-status">
      <div class="modal-header">
        <h3>{{ t('agentStatusTitle') }}</h3>
        <button class="btn-modal-close" :aria-label="t('mvClose')" @click="open = false">✕</button>
      </div>
      <dl class="agent-grid">
        <dt>VM</dt><dd>{{ h.host && h.host.online ? '🟢' : '⚪' }} {{ seen }}</dd>
        <dt>{{ t('agentCpu') }}</dt><dd>{{ h.health.cpu ?? '—' }}%</dd>
        <dt>{{ t('agentMem') }}</dt><dd>{{ h.health.mem_mb ?? '—' }} MB</dd>
        <dt>{{ t('agentDisk') }}</dt><dd>{{ h.health.disk ?? '—' }}</dd>
        <template v-for="c in h.active" :key="c"><dt>{{ NAME[c] }}</dt><dd>{{ cliState(c) }}</dd></template>
        <dt>{{ t('agentHermes') }}</dt><dd>{{ h.health.hermes === 'INSTALLED' ? t('agentInstalled') : t('agentMissing') }}</dd>
        <dt>{{ t('agentPaidKeys') }}</dt><dd :class="{ bad: h.paid > 0 }">{{ paid }}</dd>
        <dt>{{ t('agentQueue') }}</dt><dd>{{ h.host ? h.host.queue : 0 }}</dd>
      </dl>
      <p v-if="h.level === 'reauth'" class="agent-help">{{ t('agentReauthHelp') }}</p>
      <p class="agent-help">{{ t('agentLastCheck').replace('{time}', String(h.health.at || t('agentUnchecked'))) }}</p>
    </div>
  </div>
</template>

<style scoped>
.agent-badge { border: 1px solid var(--lx-line, #d9dde3); background: var(--lx-surface, #fff); color: inherit; border-radius: 999px;
  padding: 3px 10px; font-size: 12px; cursor: pointer; white-space: nowrap; min-height: 28px; }
.agent-badge.reauth { border-color: #e5484d; color: #e5484d; }
.agent-grid { display: grid; grid-template-columns: max-content 1fr; gap: 8px 16px; margin: 12px 0; }
.agent-grid dt { opacity: .7; }
.agent-grid dd { margin: 0; }
.agent-grid dd.bad { color: #e5484d; font-weight: 700; }
.agent-help { font-size: 13px; opacity: .75; white-space: pre-line; }
</style>
