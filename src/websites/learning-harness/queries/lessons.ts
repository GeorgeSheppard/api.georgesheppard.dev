import { and, asc, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { lessonComments, lessonResponses, lessons } from '@core/database/schema/index.js';
import type { DatabaseClient } from '@core/database/client.js';
import type { LessonFeedback, QuizDraft } from '@core/types/lesson.js';
import type { LessonResponse } from '../schemas.js';

type Db = DatabaseClient['db'];

export type LessonRow = typeof lessons.$inferSelect;
export type LessonResponseRow = typeof lessonResponses.$inferSelect;
export type LessonCommentRow = typeof lessonComments.$inferSelect;
export interface LessonWithResponse {
  lesson: LessonRow;
  response: LessonResponseRow | null;
  comments: LessonCommentRow[];
}

export type NewLesson = Pick<LessonRow, 'userId' | 'title' | 'body' | 'questions' | 'decision'> &
  Partial<
    Pick<
      LessonRow,
      | 'kind'
      | 'topicId'
      | 'subject'
      | 'placementRound'
      | 'extra'
      | 'purpose'
      | 'openingQuestions'
      | 'writtenBy'
      | 'check'
      | 'mapChange'
    >
  >;

async function withComments(
  db: Db,
  found: PromiseLike<Omit<LessonWithResponse, 'comments'>[]>
): Promise<LessonWithResponse[]> {
  const rows = await found;
  if (!rows.length) return [];
  const comments = await db
    .select()
    .from(lessonComments)
    .where(
      inArray(
        lessonComments.lessonId,
        rows.map(({ lesson }) => lesson.id)
      )
    )
    .orderBy(asc(lessonComments.createdUtc));
  return rows.map((row) => ({
    ...row,
    comments: comments.filter(({ lessonId }) => lessonId === row.lesson.id),
  }));
}

export async function insertLesson(db: Db, lesson: NewLesson): Promise<LessonRow> {
  const [row] = await db.insert(lessons).values(lesson).returning();
  return row;
}

export async function markLessonEmailed(db: Db, lessonId: string): Promise<void> {
  await db.update(lessons).set({ emailedUtc: new Date() }).where(eq(lessons.id, lessonId));
}

export async function findLesson(db: Db, lessonId: string): Promise<LessonWithResponse | null> {
  const [row] = await withComments(
    db,
    db
      .select({ lesson: lessons, response: lessonResponses })
      .from(lessons)
      .leftJoin(lessonResponses, eq(lessonResponses.lessonId, lessons.id))
      .where(eq(lessons.id, lessonId))
      .limit(1)
  );
  return row ?? null;
}

export async function findLessonHistory(
  db: Db,
  userId: string,
  limit: number,
  subject?: string
): Promise<LessonWithResponse[]> {
  return withComments(
    db,
    db
      .select({ lesson: lessons, response: lessonResponses })
      .from(lessons)
      .leftJoin(lessonResponses, eq(lessonResponses.lessonId, lessons.id))
      .where(and(eq(lessons.userId, userId), subject ? eq(lessons.subject, subject) : undefined))
      .orderBy(desc(lessons.createdUtc))
      .limit(limit)
  );
}

/** Submitted quizzes without feedback, however long ago they were written. */
export async function findUnmarked(db: Db, userId: string): Promise<LessonWithResponse[]> {
  return withComments(
    db,
    db
      .select({ lesson: lessons, response: lessonResponses })
      .from(lessons)
      .innerJoin(lessonResponses, eq(lessonResponses.lessonId, lessons.id))
      .where(and(eq(lessons.userId, userId), isNull(lessonResponses.feedback)))
      .orderBy(desc(lessons.createdUtc))
  );
}

export async function findPlacementQuizzes(
  db: Db,
  userId: string,
  subject: string
): Promise<LessonWithResponse[]> {
  return withComments(
    db,
    db
      .select({ lesson: lessons, response: lessonResponses })
      .from(lessons)
      .leftJoin(lessonResponses, eq(lessonResponses.lessonId, lessons.id))
      .where(
        and(
          eq(lessons.userId, userId),
          eq(lessons.subject, subject),
          isNotNull(lessons.placementRound)
        )
      )
      .orderBy(desc(lessons.createdUtc))
  );
}

/** What planning needs of every lesson, newest first. */
export async function findEarlierLessons(db: Db, userId: string) {
  return db
    .select({
      subject: lessons.subject,
      purpose: lessons.purpose,
      extra: lessons.extra,
      createdUtc: lessons.createdUtc,
      answeredUtc: lessonResponses.submittedUtc,
    })
    .from(lessons)
    .leftJoin(lessonResponses, eq(lessonResponses.lessonId, lessons.id))
    .where(and(eq(lessons.userId, userId), eq(lessons.kind, 'lesson')))
    .orderBy(desc(lessons.createdUtc));
}

export async function isLatestLessonAnswered(db: Db, userId: string): Promise<boolean> {
  const [latest] = await db
    .select({ submittedUtc: lessonResponses.submittedUtc })
    .from(lessons)
    .leftJoin(lessonResponses, eq(lessonResponses.lessonId, lessons.id))
    .where(and(eq(lessons.userId, userId), eq(lessons.kind, 'lesson')))
    .orderBy(desc(lessons.createdUtc))
    .limit(1);
  return !latest || latest.submittedUtc !== null;
}

export async function saveDraft(db: Db, lessonId: string, draft: QuizDraft): Promise<void> {
  await db.update(lessons).set({ draft }).where(eq(lessons.id, lessonId));
}

export async function insertLessonResponse(
  db: Db,
  lessonId: string,
  response: LessonResponse
): Promise<boolean> {
  const rows = await db
    .insert(lessonResponses)
    .values({ lessonId, ...response })
    .onConflictDoNothing()
    .returning({ lessonId: lessonResponses.lessonId });
  return rows.length > 0;
}

export async function updateLessonFeedback(
  db: Db,
  userId: string,
  lessonId: string,
  feedback: LessonFeedback
): Promise<boolean> {
  const [owned] = await db
    .select({ id: lessons.id })
    .from(lessons)
    .where(and(eq(lessons.id, lessonId), eq(lessons.userId, userId)));
  if (!owned) return false;

  const rows = await db
    .update(lessonResponses)
    .set({ feedback })
    .where(eq(lessonResponses.lessonId, lessonId))
    .returning({ lessonId: lessonResponses.lessonId });
  return rows.length > 0;
}
