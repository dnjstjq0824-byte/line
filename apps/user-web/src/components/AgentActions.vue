<script setup lang="ts">
// 프로젝트 봇 말풍선 아래 인라인 버튼(설계서 3-3): 진행 중 [⏹ 작업 중단], 완료 [📄 변경 파일 보기] [🔄 Git 동기화].
// 누르면 서버가 그 봇에게 제어 작업을 만들고, 결과는 봇의 새 말풍선으로 온다.
import { computed, ref } from 'vue'
import { t } from '../store/session'
import { pressAgentAction } from '../store/agent'

const props = defineProps<{ conversationId: string; messageId: string; actions: string[]; prUrl?: string }>()
const busy = ref('')
const done = ref('')
const failed = ref('')

const LABEL: Record<string, string> = { stop: 'agentStop', diff: 'agentDiff', sync: 'agentSync' }
const shown = computed(() => props.actions.filter((a) => LABEL[a]))

async function press(action: string) {
  if (busy.value) return
  busy.value = action
  failed.value = ''
  try {
    await pressAgentAction(props.conversationId, props.messageId, action)
    done.value = action
  } catch (e) {
    failed.value = e instanceof Error ? e.message : String(e)
  } finally { busy.value = '' }
}
</script>

<template>
  <div v-if="shown.length || prUrl" class="agent-actions">
    <button v-for="a in shown" :key="a" type="button" class="agent-action" :class="{ stop: a === 'stop' }"
      :disabled="!!busy || (a === 'stop' && done === 'stop')" @click="press(a)">
      {{ t(LABEL[a]) }}
    </button>
    <a v-if="prUrl" class="agent-action" :href="prUrl" target="_blank" rel="noopener noreferrer">PR ↗</a>
    <small v-if="done" class="agent-action-note" role="status">{{ t('agentActionSent') }}</small>
    <small v-if="failed" class="agent-action-note err" role="alert">{{ failed }}</small>
  </div>
</template>

<style scoped>
.agent-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; align-items: center; }
.agent-action { border: 1px solid var(--lx-line, #d9dde3); background: var(--lx-surface, #fff); color: inherit; border-radius: 10px;
  padding: 6px 12px; font-size: 13px; cursor: pointer; min-height: 36px; text-decoration: none; display: inline-flex; align-items: center; }
.agent-action.stop { border-color: #e5484d; color: #e5484d; }
.agent-action:disabled { opacity: .5; cursor: default; }
.agent-action-note { opacity: .7; }
.agent-action-note.err { color: #e5484d; opacity: 1; }
</style>
