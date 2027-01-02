import { vi } from 'vitest';
import { test, describe, expect } from '@test/fixtures.js';
import { createTestApp } from '@test/utils/app.js';
import { createMockEmailClient } from '@test/mocks/email.js';
import { config } from '@config/index.js';
import type { DatabaseClient } from '@core/database/client.js';
import { lessonResponses, lessons } from '@core/database/schema/index.js';
import type { TutorOutput } from '../agent/prompt.js';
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
  test.afterEach(async ({ dbClient }) => {
    await dbClient.db.delete(lessons);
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

    expect(await processLessonJob({ userId }, dbClient, emailClient, generator)).toBe('delivered');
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
    const run = () => processLessonJob({ userId }, dbClient, createMockEmailClient(), generator);

    await insertLesson(dbClient.db, { ...lesson, userId });
    expect(await run()).toBe('already-sent');

    await dbClient.db.delete(lessons);
    const [oldest] = await Promise.all([3, 2, 1].map((d) => storeLesson(dbClient, daysAgo(d))));
    expect(await run()).toBe('waiting-for-answers');
    expect(generator.generate).not.toHaveBeenCalled();

    await insertLessonResponse(dbClient.db, oldest, { answers });
    expect(await run()).toBe('delivered');
  });

  test('queues a job for the learner when the cron endpoint is called', async ({ queueClient }) => {
    const app = await createTestApp({ queueClient });
    const call = (key: string) =>
      app.request('/learning-harness/queue-lesson', { headers: { 'x-api-key': key } });

    expect((await call('wrong')).status).toBe(401);
    expect((await call(config.API_KEY)).status).toBe(204);

    const { channel, lessonQueue } = queueClient;
    await vi.waitFor(async () => {
      const message = await channel.get(lessonQueue, { noAck: true });
      expect(message && JSON.parse(message.content.toString())).toEqual({ userId });
    });
  });
});
