import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';

// LINE parity: group talk rows prefix the last sender's name
// ("Name: preview"). 1:1 rows, own messages, unsent messages, and
// unresolvable senders show the preview alone. The logic lives in the
// ChatList SFC, so this pins the wiring by source (repo tripwire style);
// the shared name resolution itself is covered by group_sender.test.mjs.
const listSource = (await readFile(new URL('../apps/user-web/src/components/ChatList.vue', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');

test('ChatList preview resolves the sender through the shared helper', () => {
  assert.ok(listSource.includes("from '../../../shared/sender_name'"), 'sender_name import missing');
  assert.ok(listSource.includes('senderDisplayName(last,'), 'senderDisplayName call missing');
});

test('ChatList preview prefixes the name on group rows only', () => {
  assert.ok(listSource.includes("c.kind === 'group'"), 'group-only gate missing');
  assert.ok(listSource.includes('`${name}: ${body}`'), 'name prefix missing');
});

test('ChatList preview skips the prefix for own messages', () => {
  assert.ok(listSource.includes('last.sender_id !== currentUser.value?.id'), 'own-message exclusion missing');
});

test('ChatList preview keeps the unsent and empty guards first', () => {
  const unsentAt = listSource.indexOf("if (last.unsent) return t('mvMsgUnsent')");
  const prefixAt = listSource.indexOf('`${name}: ${body}`');
  assert.ok(unsentAt !== -1, 'unsent guard missing');
  assert.ok(prefixAt !== -1, 'name prefix missing');
  assert.ok(unsentAt < prefixAt, 'unsent guard must come before the prefix');
});
