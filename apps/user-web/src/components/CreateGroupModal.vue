<script setup lang="ts">
// P2 split: group-create modal, extracted verbatim from views/MessengerView.vue.
// Inputs are two-way models; creation and join-by-link emit upward.
// Visibility stays outside.
import { t } from '../store/session'
import type { User } from '../../../shared/api'
import { vDialog } from '../directives/dialog'
import LunoIcon from './LunoIcon.vue'
import { computed } from 'vue'
import { isProjectBot, projectByBot } from '../store/agent'

const groupTitle = defineModel<string>('groupTitle', { default: '' })
const selectedFriendIds = defineModel<string[]>('selectedFriendIds', { default: () => [] })
const joinLink = defineModel<string>('joinLink', { default: '' })

const props = defineProps<{
  friends: User[]
}>()
// GCP remote dev (blueprint 3-1): project bots get their own checkbox section.
const projectBots = computed(() => props.friends.filter((f) => isProjectBot(f.id)))
const people = computed(() => props.friends.filter((f) => !isProjectBot(f.id)))

const emit = defineEmits<{
  close: []
  submit: []
  join: []
}>()
</script>

<template>
  <div class="modal-backdrop" v-dialog="() => emit('close')" @click.self="emit('close')">
    <div class="standard-modal-box">
      <div class="modal-header">
        <h3>{{ t('mvGroupTitle') }}</h3>
        <button class="btn-modal-close" @click="emit('close')" :aria-label="t('mvClose')"><LunoIcon name="close" :size="18" /></button>
      </div>
      <div class="modal-body-form">
        <label>{{ t('mvGroupName') }}</label>
        <input v-model="groupTitle" :placeholder="t('mvGroupNamePh')" />
        <label>{{ t('mvGroupInvite').replace('{n}', String(selectedFriendIds.length)) }}</label>
        <div v-if="projectBots.length" class="select-friends-scroll">
          <strong>{{ t('agentProjectBots') }}</strong>
          <label v-for="f in projectBots" :key="f.id" class="friend-check-item">
            <input v-model="selectedFriendIds" type="checkbox" :value="f.id" />
            <span>@{{ projectByBot(f.id)?.handle }} · {{ f.display_name }}</span>
          </label>
        </div>
        <div class="select-friends-scroll">
          <label v-for="f in people" :key="f.id" class="friend-check-item">
            <input v-model="selectedFriendIds" type="checkbox" :value="f.id" />
            <span>{{ f.display_name }}</span>
          </label>
        </div>
        <div class="modal-actions-right">
          <button class="btn-secondary" @click="emit('close')">{{ t('mvCancel') }}</button>
          <button class="btn-primary" :disabled="!groupTitle.trim() || !selectedFriendIds.length" @click="emit('submit')">{{ t('mvCreateGroup') }}</button>
        </div>
        <div class="setting-group">
          <strong>{{ t('gsJoinByLink') }}</strong>
          <div class="flex-row">
            <input v-model="joinLink" :placeholder="t('gsJoinPh')" @keydown.enter.prevent="emit('join')" />
            <button class="btn-secondary" :disabled="!joinLink.trim()" @click="emit('join')">{{ t('gsJoin') }}</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
