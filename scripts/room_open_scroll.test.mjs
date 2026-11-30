import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';

// Room-open scroll (2026-11-30): a room must open at the newest message.
// A single 40ms pin fired before first paint and stranded rooms at the top
// (browser-measured: 0 rows at +150ms, scrollTop 0 forever after). These
// tripwires pin the staged pinning; the browser probe is the real verdict.
const scrollSrc = await readFile(new URL('../apps/user-web/src/composables/useRoomScroll.ts', import.meta.url), 'utf8');
const viewSrc = await readFile(new URL('../apps/user-web/src/views/MessengerView.vue', import.meta.url), 'utf8');

test('room open pins after the render flush, not on a lone timer', () => {
  assert.match(scrollSrc, /nextTick\(\)\.then\(\(\) => \{[\s\S]*?pin\(\)[\s\S]*?setTimeout\(pin, 150\)[\s\S]*?setTimeout\(pin, 500\)/);
  assert.ok(!scrollSrc.includes('}, 40)'), 'single-shot 40ms pin is gone');
});

test('room open scrolls after the list and poll re-renders land', () => {
  assert.match(viewSrc, /await Promise\.all\(\[loadChats\(\), loadPolls\(convId\)\]\)[\s\S]{0,300}?scrollToBottom\(\)/);
});
