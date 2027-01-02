import type { Context } from 'hono';
import { config } from '@config/index.js';
import type { LessonJob } from '@core/queue/client.js';

export function queueLesson(c: Context): boolean {
  if (!config.LEARNING_HARNESS_USER_ID) return false;

  const { channel, lessonQueue } = c.get('queueClient');
  const job: LessonJob = { userId: config.LEARNING_HARNESS_USER_ID };
  channel.sendToQueue(lessonQueue, Buffer.from(JSON.stringify(job)), { persistent: true });
  return true;
}
