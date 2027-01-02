import { enqueueLessonJob } from '@core/queue/client.js';
import type { ContextWithUserId } from '@core/types/context.js';
import { findDelivery, setExtraLessonRequested } from '../../queries/delivery.js';
import { isLatestLessonAnswered } from '../../queries/lessons.js';

/** Returns why an extra lesson can't be written, if it can't. */
export async function requestLesson(c: ContextWithUserId): Promise<string | undefined> {
  const { db } = c.get('databaseClient');
  const userId = c.get('userId');

  const delivery = await findDelivery(db);
  if (!delivery?.sendTo || delivery.userId !== userId) return 'Daily lessons are off';
  if (delivery.lessonRequested) return;
  // Each lesson builds on the last answers
  if (!(await isLatestLessonAnswered(db, userId))) return 'Answer the latest quiz first';

  await setExtraLessonRequested(db, userId, true);
  enqueueLessonJob(c.get('queueClient'));
}
