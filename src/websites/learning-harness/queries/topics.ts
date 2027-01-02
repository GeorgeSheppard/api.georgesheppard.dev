import { and, asc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import type { DatabaseClient } from '@core/database/client.js';
import {
  lessonResponses,
  lessons,
  topicEvidence,
  topicLinks,
  topics,
  units,
} from '@core/database/schema/index.js';
import type { MapChange, TopicLink } from '@core/types/lesson.js';

type Db = DatabaseClient['db'];

export type TopicRow = typeof topics.$inferSelect;
export type UnitRow = typeof units.$inferSelect;
export type NewUnit = Pick<UnitRow, 'name' | 'subject' | 'outcome' | 'task'> & {
  topicIds: string[];
};
export type NewEvidence = typeof topicEvidence.$inferInsert;
export type Evidence = typeof topicEvidence.$inferSelect & { answeredUtc: Date };

export interface StoredMap {
  topics: TopicRow[];
  links: TopicLink[];
  /** Oldest first */
  evidence: Evidence[];
  /** Lessons and quizzes written about a topic */
  written: { id: string; kind: 'lesson' | 'quiz'; topicId: string | null; answered: boolean }[];
  /** The unfinished ones */
  units: UnitRow[];
}

export async function findStoredMap(db: Db, userId: string): Promise<StoredMap> {
  const [topicRows, links, evidence, written, unitRows] = await Promise.all([
    db.select().from(topics).where(eq(topics.userId, userId)).orderBy(asc(topics.createdUtc)),
    db
      .select({ from: topicLinks.from, to: topicLinks.to })
      .from(topicLinks)
      .where(eq(topicLinks.userId, userId)),
    db
      .select({ evidence: topicEvidence, answeredUtc: lessonResponses.submittedUtc })
      .from(topicEvidence)
      .innerJoin(lessonResponses, eq(lessonResponses.lessonId, topicEvidence.lessonId))
      .where(eq(topicEvidence.userId, userId))
      .orderBy(asc(lessonResponses.submittedUtc), asc(topicEvidence.questionId)),
    db
      .select({
        id: lessons.id,
        kind: lessons.kind,
        topicId: lessons.topicId,
        answeredUtc: lessonResponses.submittedUtc,
      })
      .from(lessons)
      .leftJoin(lessonResponses, eq(lessonResponses.lessonId, lessons.id))
      .where(and(eq(lessons.userId, userId), isNotNull(lessons.topicId))),
    db
      .select()
      .from(units)
      .where(and(eq(units.userId, userId), isNull(units.finishedUtc)))
      .orderBy(asc(units.createdUtc)),
  ]);
  return {
    topics: topicRows,
    links,
    units: unitRows,
    evidence: evidence.map((row) => ({ ...row.evidence, answeredUtc: row.answeredUtc })),
    written: written.map(({ answeredUtc, ...lesson }) => ({
      ...lesson,
      answered: answeredUtc !== null,
    })),
  };
}

export async function findSubjectsOnMap(db: Db, userId: string): Promise<string[]> {
  const rows = await db
    .select({ subject: topics.subject })
    .from(topics)
    .where(eq(topics.userId, userId))
    .groupBy(topics.subject)
    .orderBy(asc(topics.subject));
  return rows.map(({ subject }) => subject);
}

export async function saveMapChange(
  db: Db,
  userId: string,
  { topics: newTopics, addLinks, removeLinks }: MapChange
): Promise<void> {
  if (newTopics.length) {
    await db
      .insert(topics)
      .values(newTopics.map((topic) => ({ ...topic, userId })))
      .onConflictDoNothing();
  }
  for (const { from, to } of removeLinks) {
    await db
      .delete(topicLinks)
      .where(and(eq(topicLinks.userId, userId), eq(topicLinks.from, from), eq(topicLinks.to, to)));
  }
  if (addLinks.length) {
    await db
      .insert(topicLinks)
      .values(addLinks.map(({ from, to }) => ({ from, to, userId })))
      .onConflictDoNothing();
  }
}

export async function findFinishedUnits(db: Db, userId: string): Promise<UnitRow[]> {
  return db
    .select()
    .from(units)
    .where(and(eq(units.userId, userId), isNotNull(units.finishedUtc)))
    .orderBy(asc(units.createdUtc));
}

export async function insertUnit(
  db: Db,
  userId: string,
  { topicIds, ...unit }: NewUnit
): Promise<void> {
  const [{ id }] = await db
    .insert(units)
    .values({ ...unit, userId })
    .returning();
  await db
    .update(topics)
    .set({ unitId: id })
    .where(and(eq(topics.userId, userId), inArray(topics.id, topicIds)));
}

export async function finishUnit(db: Db, unitId: string): Promise<void> {
  await db.update(units).set({ finishedUtc: new Date() }).where(eq(units.id, unitId));
}

export async function insertEvidence(db: Db, evidence: NewEvidence[]): Promise<void> {
  if (evidence.length) await db.insert(topicEvidence).values(evidence).onConflictDoNothing();
}

/** One topic at a time can be next, so asking for one replaces the last. */
export async function setLessonRequested(
  db: Db,
  userId: string,
  topicId: string,
  lessonRequested: boolean
): Promise<void> {
  if (lessonRequested) {
    await db
      .update(topics)
      .set({ lessonRequested: false })
      .where(and(eq(topics.userId, userId), eq(topics.lessonRequested, true)));
  }
  await db.update(topics).set({ lessonRequested }).where(isTopic(userId, topicId));
}

export async function requestQuiz(db: Db, userId: string, topicId: string): Promise<void> {
  await db.update(topics).set({ quizRequested: true }).where(isTopic(userId, topicId));
}

export async function clearQuizRequest(db: Db, userId: string, topicId: string): Promise<void> {
  await db.update(topics).set({ quizRequested: false }).where(isTopic(userId, topicId));
}

const isTopic = (userId: string, topicId: string) =>
  and(eq(topics.userId, userId), eq(topics.id, topicId));
