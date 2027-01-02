import { test, describe, expect } from '@test/fixtures.js';
import { createTestApp } from '@test/utils/app.js';
import { createMockEmailClient } from '@test/mocks/email.js';
import { createMockContext } from '@test/utils/mock-context.js';
import { signJwt } from '@core/utils/jwt.js';
import { lessonDelivery, lessons } from '@core/database/schema/index.js';
import type { ContextWithUserId } from '@core/types/context.js';
import type { App } from '../../server.js';
import { findDelivery, startDelivery } from './queries/delivery.js';
import { createLesson } from './endpoints/create-lesson/create-lesson.js';
import { getLessonHistory } from './endpoints/get-lesson-history/get-lesson-history.js';
import { saveLessonFeedback } from './endpoints/save-lesson-feedback/save-lesson-feedback.js';

const request = {
  title: 'Feedback and delay',
  body: [{ type: 'p' as const, text: 'Late information makes loops swing.' }],
  questions: [
    { id: 'q1', prompt: 'Pick one', options: ['Steer more', 'Steer less'] },
    { id: 'q2', prompt: 'Why?' },
  ],
  decision: 'First lesson',
};

const answers = {
  'q1-choice': 'Steer less',
  'q1-confidence': 'Unsure',
  'q2-text': 'It reacts to <b>old</b> data',
  'q2-confidence': 'Certain',
  'q2-unclear': 'Damping',
  level: 'About right',
};

const post = (app: App, path: string, form: Record<string, string>) =>
  app.request(path, { method: 'POST', body: new URLSearchParams(form) });

describe('LearningHarness', () => {
  test.afterEach(async ({ dbClient }) => {
    await dbClient.db.delete(lessons);
    await dbClient.db.delete(lessonDelivery);
  });

  test('takes a lesson from creation to quiz to feedback', async ({ dbClient }) => {
    const app = await createTestApp({ databaseClient: dbClient });
    const c = (userId = 'test-learner') =>
      createMockContext<ContextWithUserId>({
        userId,
        databaseClient: dbClient,
        emailClient: createMockEmailClient(),
      });

    await startDelivery(dbClient.db, 'test-learner', 'learner@example.com');
    const { lessonId, emailed } = await createLesson(c(), request);
    expect(emailed).toBe(true);
    const pathname = `/learning-harness/quiz/${lessonId}`;

    const quiz = await app.request(pathname);
    expect(quiz.status).toBe(200);
    expect(await quiz.text()).toContain('name="q1-choice"');

    expect((await post(app, pathname, { ...answers, 'q2-confidence': '' })).status).toBe(400);
    expect(
      (await saveLessonFeedback(c(), { lessonId, feedback: { overall: 'x', byQuestion: {} } }))
        .success
    ).toBe(false);

    const submitted = await post(app, pathname, answers);
    expect(submitted.status).toBe(303);
    expect(submitted.headers.get('location')).toBe(pathname);

    await post(app, pathname, { ...answers, 'q2-text': 'changed my mind' });
    const feedback = { overall: 'Good instinct.', byQuestion: { q2: 'Yes, and damping is next.' } };
    expect((await saveLessonFeedback(c('someone-else'), { lessonId, feedback })).success).toBe(
      false
    );
    expect((await saveLessonFeedback(c(), { lessonId, feedback })).success).toBe(true);

    const page = await (await app.request(pathname)).text();
    expect(page).toContain('It reacts to &lt;b&gt;old&lt;/b&gt; data');
    expect(page).toContain('Yes, and damping is next.');
    expect(page).not.toContain('<form');

    const history = await getLessonHistory(c(), { limit: 10 });
    expect(history.lessons).toHaveLength(1);
    expect(history.lessons[0]).toMatchObject({
      id: lessonId,
      decision: 'First lesson',
      emailed: true,
      response: {
        answers: [
          { questionId: 'q1', choice: 'Steer less', confidence: 'Unsure' },
          { questionId: 'q2', text: 'It reacts to <b>old</b> data', unclear: 'Damping' },
        ],
        level: 'About right',
        feedback,
      },
    });
    expect((await getLessonHistory(c('someone-else'), { limit: 10 })).lessons).toEqual([]);
  });

  test('serves the website endpoints to the owner only', async ({ dbClient }) => {
    const app = await createTestApp({ databaseClient: dbClient });
    const c = createMockContext<ContextWithUserId>({
      userId: 'test-learner',
      databaseClient: dbClient,
      emailClient: createMockEmailClient(),
    });
    const { lessonId } = await createLesson(c, request);
    const call = async (userId: string, method: string, path: string, body?: unknown) =>
      app.request(`/learning-harness${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${await signJwt(userId)}`,
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
      });

    const path = `/lessons/${lessonId}`;
    const response = {
      answers: [
        { questionId: 'q1', choice: 'Steer less', text: '', confidence: 'Unsure' },
        { questionId: 'q2', text: 'Old data', confidence: 'Certain' },
      ],
    };

    expect((await app.request(`/learning-harness${path}`)).status).toBe(401);
    expect((await call('someone-else', 'GET', path)).status).toBe(404);
    expect((await call('someone-else', 'POST', `${path}/response`, response)).status).toBe(404);
    expect(
      (await call('test-learner', 'POST', `${path}/response`, { answers: [response.answers[0]] }))
        .status
    ).toBe(400);
    expect((await call('test-learner', 'POST', `${path}/response`, response)).status).toBe(204);
    expect((await call('test-learner', 'POST', `${path}/response`, response)).status).toBe(409);

    const list = await call('test-learner', 'GET', '/lessons?limit=5');
    expect(await list.json()).toMatchObject({ lessons: [{ id: lessonId, response }] });

    const preferences = { topics: 'Agent evaluation', avoid: 'Trivia', minutesPerLesson: 15 };
    const getPreferences = async (userId: string) =>
      (await call(userId, 'GET', '/preferences')).json();
    expect((await call('test-learner', 'PUT', '/preferences', preferences)).status).toBe(200);
    expect(await getPreferences('test-learner')).toEqual(preferences);
    expect(await getPreferences('someone-else')).toMatchObject({ topics: '' });
  });

  test('returns 404 for unknown quizzes', async ({ dbClient }) => {
    const app = await createTestApp({ databaseClient: dbClient });
    const path = '/learning-harness/quiz/550e8400-e29b-41d4-a716-446655440000';
    expect((await app.request(path)).status).toBe(404);
    expect((await post(app, path, answers)).status).toBe(404);
  });

  test('exposes the tools over MCP', async ({ dbClient }) => {
    const app = await createTestApp({ databaseClient: dbClient });
    const response = await app.request('/mcp', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${await signJwt('test-learner')}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'get_lesson_history', arguments: {} },
      }),
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('"structuredContent":{"lessons":[]}');
  });

  test('gives the lessons to the first account that turns them on', async ({
    dbClient,
    queueClient,
  }) => {
    const { db } = dbClient;
    const app = await createTestApp({ databaseClient: dbClient, queueClient });
    const call = async (userId: string, method: string, sendTo?: string) =>
      app.request('/learning-harness/delivery', {
        method,
        headers: {
          Authorization: `Bearer ${await signJwt(userId)}`,
          'Content-Type': 'application/json',
        },
        body: sendTo ? JSON.stringify({ sendTo }) : undefined,
      });
    const status = async (userId: string) => (await call(userId, 'GET')).json();

    expect((await app.request('/learning-harness/delivery')).status).toBe(401);
    expect(await status('learner')).toEqual({ status: 'off' });
    expect((await call('learner', 'PUT', 'not an email')).status).toBe(400);
    expect((await call('learner', 'DELETE')).status).toBe(204);
    expect(await findDelivery(db)).toBeNull();

    expect((await call('learner', 'PUT', 'reader@example.com')).status).toBe(200);
    expect(await status('learner')).toEqual({ status: 'on', sendTo: 'reader@example.com' });
    const [stored] = await db.select().from(lessonDelivery);
    expect(stored.encryptedSendTo).not.toContain('reader');

    expect(await status('someone-else')).toEqual({ status: 'taken' });
    expect((await call('someone-else', 'PUT', 'theirs@example.com')).status).toBe(409);
    expect((await call('someone-else', 'DELETE')).status).toBe(204);
    expect(await findDelivery(db)).toEqual({ userId: 'learner', sendTo: 'reader@example.com' });

    expect((await call('learner', 'PUT', 'new@example.com')).status).toBe(200);
    expect(await status('learner')).toEqual({ status: 'on', sendTo: 'new@example.com' });

    // Stopping keeps the place, so nobody else can take it
    await call('learner', 'DELETE');
    expect(await status('learner')).toEqual({ status: 'off' });
    expect((await call('someone-else', 'PUT', 'theirs@example.com')).status).toBe(409);
  });
});
