import { vi } from 'vitest';
import { test, describe, expect } from '@test/fixtures.js';
import { createTestApp } from '@test/utils/app.js';
import { createMockEmailClient } from '@test/mocks/email.js';
import { signJwt } from '@core/utils/jwt.js';
import type { DatabaseClient } from '@core/database/client.js';
import { lessonDelivery, lessonResponses, lessons } from '@core/database/schema/index.js';
import type { TutorOutput } from '../agent/prompt.js';
import { startDelivery, stopDelivery } from '../queries/delivery.js';
import { findLessonHistory, insertLesson, insertLessonResponse } from '../queries/lessons.js';
import { processLessonJob } from './lesson-worker.js';

const userId = 'test-learner';
const lesson = {
  title: 'Base rates',
  body: [{ type: 'p' as const, text: 'Start from how common the thing is.' }],
  questions: [{ id: 'q1', prompt: 'Why?' }],
  decision: 'Builds on the last answer',
};
const answers = [{ questionId: 'q1', text: 'Chance', confidence: 'Certain' as const }];
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

const generatorReturning = (output: TutorOutput) => ({
  generate: vi.fn().mockResolvedValue(output),
});

async function storeLesson(
  { db }: DatabaseClient,
  createdUtc: Date,
  owner = userId
): Promise<string> {
  const [row] = await db
    .insert(lessons)
    .values({ ...lesson, userId: owner, createdUtc })
    .returning();
  return row.id;
}

describe('processLessonJob', () => {
  test.beforeEach(({ dbClient }) => startDelivery(dbClient.db, userId, 'reader@example.com'));

  test.afterEach(async ({ dbClient }) => {
    await dbClient.db.delete(lessons);
    await dbClient.db.delete(lessonDelivery);
  });

  test('marks unmarked quizzes, then stores and emails the next lesson', async ({ dbClient }) => {
    const { db } = dbClient;
    const marked = await storeLesson(dbClient, daysAgo(2));
    const unmarked = await storeLesson(dbClient, daysAgo(1));
    const someoneElses = await storeLesson(dbClient, daysAgo(1), 'someone-else');
    const earlier = { overall: 'Earlier feedback', byQuestion: {} };
    await insertLessonResponse(db, marked, { answers });
    await db.update(lessonResponses).set({ feedback: earlier });
    await insertLessonResponse(db, unmarked, { answers });
    await insertLessonResponse(db, someoneElses, { answers });

    const marks = { overall: 'Good start', byQuestion: { q1: 'And selection?' } };
    const generator = generatorReturning({
      feedback: [marked, unmarked, someoneElses].map((lessonId) => ({ lessonId, feedback: marks })),
      lesson,
    });
    const emailClient = createMockEmailClient();

    expect(await processLessonJob(dbClient, emailClient, generator)).toBe('delivered');
    expect(emailClient.sendHtmlEmail).toHaveBeenCalledOnce();

    const [{ prompt }] = generator.generate.mock.calls[0];
    expect(JSON.parse(prompt)).toMatchObject({
      preferences: { minutesPerLesson: 10 },
      lessons: [{ id: unmarked, response: { answers } }, { id: marked }],
    });

    const [latest, second, third] = await findLessonHistory(db, userId, 10);
    expect(latest.lesson.decision).toBe('Builds on the last answer');
    expect(latest.lesson.writtenBy).toMatch(/prompt-v\d+$/);
    expect(latest.lesson.emailedUtc).not.toBeNull();
    expect(second.response?.feedback).toEqual(marks);
    expect(third.response?.feedback).toEqual(earlier);
    const [other] = await findLessonHistory(db, 'someone-else', 1);
    expect(other.response?.feedback).toBeNull();
  });

  test('sends one lesson a day and waits after three unanswered', async ({ dbClient }) => {
    const generator = generatorReturning({ feedback: [], lesson });
    const run = () => processLessonJob(dbClient, createMockEmailClient(), generator);

    await insertLesson(dbClient.db, { ...lesson, userId });
    expect(await run()).toBe('already-sent');

    await dbClient.db.delete(lessons);
    const [oldest] = await Promise.all([3, 2, 1].map((d) => storeLesson(dbClient, daysAgo(d))));
    expect(await run()).toBe('waiting-for-answers');
    expect(generator.generate).not.toHaveBeenCalled();

    await insertLessonResponse(dbClient.db, oldest, { answers });
    await stopDelivery(dbClient.db, userId);
    expect(await run()).toBe('turned-off');
    await startDelivery(dbClient.db, userId, 'reader@example.com');
    expect(await run()).toBe('delivered');
  });

  test('queues a lesson when daily lessons are turned on', async ({ dbClient, queueClient }) => {
    const app = await createTestApp({ databaseClient: dbClient, queueClient });
    const turnOn = async (user: string) =>
      app.request('/learning-harness/delivery', {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${await signJwt(user)}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ sendTo: 'reader@example.com' }),
      });
    const { channel, lessonQueue } = queueClient;

    expect((await turnOn('someone-else')).status).toBe(409);
    expect(await channel.get(lessonQueue, { noAck: true })).toBe(false);

    expect((await turnOn(userId)).status).toBe(200);
    await vi.waitFor(async () =>
      expect(await channel.get(lessonQueue, { noAck: true })).toBeTruthy()
    );
  });
});
