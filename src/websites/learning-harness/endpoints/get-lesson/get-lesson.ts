import type { ContextWithUserId } from '@core/types/context.js';
import { findLesson } from '../../queries/lessons.js';
import type { Lesson } from '../../schemas.js';
import { toLesson } from '../../utils/lesson.js';

export async function getLesson(c: ContextWithUserId, lessonId: string): Promise<Lesson | null> {
  const found = await findLesson(c.get('databaseClient').db, lessonId);
  return found && found.lesson.userId === c.get('userId') ? toLesson(found) : null;
}
