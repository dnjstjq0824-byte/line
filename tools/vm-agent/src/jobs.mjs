// 서버 작업 1건 처리: 라우팅 → 제어는 바로 답, 작업은 큐에 넣고(백그라운드) 즉시 complete.
import { routeJob } from './router/route.mjs';
import { groupContext } from './router/context.mjs';
import { handleControl } from './tasks/control.mjs';
import { runTask } from './tasks/run-task.mjs';
import { infoCard } from './tasks/cards.mjs';

export async function handleJob(ctx, job, log) {
  const slug = ctx.slugOfBot(job.bot_id);
  if (!slug) {
    await ctx.client.complete(job.id, 'failed', { error: 'bot not in registry' }).catch(() => {});
    return;
  }
  const route = routeJob(job, { staleMinutes: ctx.cfg.staleMinutes });
  const p = job.payload || {};
  const reply = (text) => ctx.client.post({ botId: job.bot_id, roomId: job.room_id, body: infoCard(text).body, replyTo: p.message_id });
  try {
    if (route.type === 'ignore') {
      if (route.notify) await reply(`⌛ ${ctx.cfg.staleMinutes}분 넘게 지난 메시지라 실행하지 않았습니다. 다시 보내 주세요.`);
      await ctx.client.complete(job.id, 'done', { result: { ignored: route.reason } });
      return;
    }
    if (route.type === 'control') {
      const text = await handleControl(ctx, slug, route);
      await reply(text);
      await ctx.client.complete(job.id, 'done', { result: { control: route.action } });
      return;
    }
    const context = route.roomKind === 'group'
      ? await groupContext(ctx.client, { roomId: job.room_id, selfBotId: job.bot_id, messageId: route.messageId, limit: ctx.cfg.contextMessages })
      : '';
    const task = ctx.tasks.create({ slug, botId: job.bot_id, roomId: job.room_id, engine: route.engine, prompt: route.prompt,
      readOnly: route.readOnly, messageId: route.messageId, authorId: route.authorId, roomKind: route.roomKind, context });
    await ctx.client.complete(job.id, 'done', { result: { task_id: task.id } });
    log(`task ${task.id} ${slug} engine=${route.engine}`);
    runTask(ctx, task).catch((err) => log(`task ${task.id} crashed: ${err && err.message}`));
  } catch (err) {
    log(`job ${job.id} failed: ${err && err.message}`);
    await ctx.client.complete(job.id, 'failed', { error: String((err && err.message) || err).slice(0, 300) }).catch(() => {});
  }
}
