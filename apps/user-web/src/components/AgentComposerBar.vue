<script setup lang="ts">
// 입력창 바로 위 1-Tap 엔진 칩 5개(설계서 3-2) + "@" 멘션 팝업(3-1).
// 프로젝트 봇이 있는 방에서만 보인다. 기본은 자동(헤르메스), 방마다 마지막 선택을 기억한다.
import { computed } from 'vue'
import { t } from '../store/session'
import { activeEngines, engineFor, setEngine, roomProjects, pickMention, type Engine } from '../store/agent'

const props = defineProps<{ conversationId: string; memberIds: string[]; draft: string; group: boolean }>()
const emit = defineEmits<{ insert: [text: string] }>()

const LABEL: Record<Engine, string> = { auto: '', claude: 'Claude', gemini: 'Gemini', codex: 'Codex', muse: 'Muse' }
const label = (e: Engine) => (e === 'auto' ? t('agentEngineAuto') : LABEL[e])
const current = computed(() => engineFor(props.conversationId))
const bots = computed(() => roomProjects(props.memberIds))

// "@" popup: the word being typed at the end of the draft starts with @.
const query = computed(() => {
  const m = props.draft.match(/(^|\s)@([\w.]*)$/)
  return m ? m[2].toLowerCase() : null
})
const matches = computed(() => (query.value === null ? [] : bots.value.filter((b) =>
  b.handle.includes(query.value as string) || b.display_name.toLowerCase().includes(query.value as string))))

function choose(botId: string, handle: string) {
  pickMention(props.conversationId, botId)
  emit('insert', props.draft.replace(/@[\w.]*$/, `@${handle} `))
}
</script>

<template>
  <div v-if="bots.length" class="agent-bar">
    <div v-if="matches.length" class="agent-mentions" role="listbox" :aria-label="t('agentMentionHint')">
      <button v-for="b in matches" :key="b.bot_id" type="button" class="agent-mention" role="option" @click="choose(b.bot_id, b.handle)">
        <strong>@{{ b.handle }}</strong><span>{{ b.display_name }}</span>
      </button>
    </div>
    <div class="agent-chips" role="radiogroup" :aria-label="t('agentEngineLabel')">
      <button v-for="e in activeEngines" :key="e" type="button" class="agent-chip" :class="{ on: current === e }" role="radio"
        :aria-checked="current === e" @click="setEngine(conversationId, e)">{{ label(e) }}</button>
    </div>
  </div>
</template>

<style scoped>
.agent-bar { position: relative; padding: 4px 12px 0; }
.agent-chips { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; }
.agent-chip { flex: none; border: 1px solid var(--lx-line, #d9dde3); background: var(--lx-surface, #fff); color: inherit;
  border-radius: 999px; padding: 5px 12px; font-size: 13px; cursor: pointer; min-height: 32px; }
.agent-chip.on { background: var(--lx-accent, #06c755); border-color: var(--lx-accent, #06c755); color: #fff; font-weight: 600; }
.agent-mentions { position: absolute; bottom: calc(100% + 4px); left: 12px; right: 12px; max-height: 220px; overflow-y: auto; z-index: 20;
  background: var(--lx-surface, #fff); border: 1px solid var(--lx-line, #d9dde3); border-radius: 12px; box-shadow: 0 8px 24px rgba(0,0,0,.12); }
.agent-mention { display: flex; gap: 8px; align-items: center; width: 100%; padding: 10px 14px; border: 0; background: none; color: inherit; text-align: left; cursor: pointer; min-height: 44px; }
.agent-mention:hover, .agent-mention:focus-visible { background: var(--lx-hover, rgba(0,0,0,.05)); }
.agent-mention span { opacity: .7; font-size: 13px; }
</style>
