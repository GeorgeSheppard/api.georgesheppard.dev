import { and, eq, isNull } from 'drizzle-orm';
import { lessonComments, lessons } from '@core/database/schema/index.js';
import type { DatabaseClient } from '@core/database/client.js';
import type { LessonBlock, LessonCorrection } from '@core/types/lesson.js';

type Db = DatabaseClient['db'];

export async function insertComment(
  db: Db,
  comment: Pick<typeof lessonComments.$inferInsert, 'lessonId' | 'kind' | 'blockIndex' | 'text'>
): Promise<void> {
  await db.insert(lessonComments).values(comment);
}

export async function findLessonsToReplyTo(db: Db, userId: string): Promise<string[]> {
  const rows = await db
    .selectDistinct({ lessonId: lessonComments.lessonId })
    .from(lessonComments)
    .innerJoin(lessons, eq(lessons.id, lessonComments.lessonId))
    .where(and(eq(lessons.userId, userId), isNull(lessonComments.reply)));
  return rows.map(({ lessonId }) => lessonId);
}

export async function saveReply(
  db: Db,
  commentId: string,
  reply: string,
  corrections: LessonCorrection[]
): Promise<void> {
  await db
    .update(lessonComments)
    .set({ reply, corrections })
    .where(eq(lessonComments.id, commentId));
}

export async function updateLessonBody(
  db: Db,
  lessonId: string,
  body: LessonBlock[]
): Promise<void> {
  await db.update(lessons).set({ body }).where(eq(lessons.id, lessonId));
}
