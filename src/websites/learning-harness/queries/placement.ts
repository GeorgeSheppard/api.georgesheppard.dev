import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import type { DatabaseClient } from '@core/database/client.js';
import { lessonResponses, lessons, placementRequests } from '@core/database/schema/index.js';

type Db = DatabaseClient['db'];

export interface Placement {
  subject: string;
  /** Unset until the quiz is written */
  quiz?: { id: string; createdUtc: Date };
}

/** The placement quizzes that are asked for or unanswered. */
export async function findOpenPlacements(db: Db, userId: string): Promise<Placement[]> {
  const [requests, quizzes] = await Promise.all([
    db.select().from(placementRequests).where(eq(placementRequests.userId, userId)),
    db
      .select({ subject: lessons.subject, id: lessons.id, createdUtc: lessons.createdUtc })
      .from(lessons)
      .leftJoin(lessonResponses, eq(lessonResponses.lessonId, lessons.id))
      .where(
        and(
          eq(lessons.userId, userId),
          isNotNull(lessons.subject),
          isNull(lessonResponses.lessonId)
        )
      ),
  ]);
  return [
    ...requests.map(({ subject }) => ({ subject })),
    ...quizzes.map(({ subject, ...quiz }) => ({ subject: subject!, quiz })),
  ];
}

export async function requestPlacement(db: Db, userId: string, subjects: string[]): Promise<void> {
  if (!subjects.length) return;
  await db
    .insert(placementRequests)
    .values(subjects.map((subject) => ({ userId, subject })))
    .onConflictDoNothing();
}

export async function clearPlacementRequest(
  db: Db,
  userId: string,
  subject: string
): Promise<void> {
  await db
    .delete(placementRequests)
    .where(and(eq(placementRequests.userId, userId), eq(placementRequests.subject, subject)));
}
