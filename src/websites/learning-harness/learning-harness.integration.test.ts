import { test, describe, expect } from '@test/fixtures.js';
import { createTestApp } from '@test/utils/app.js';
import { createMockEmailClient } from '@test/mocks/email.js';
import { createMockContext } from '@test/utils/mock-context.js';
import { signJwt } from '@core/utils/jwt.js';
import { lessonDelivery, lessons, topics } from '@core/database/schema/index.js';
import type { ContextWithUserId } from '@core/types/context.js';
import { saveMapChange } from './queries/topics.js';
import { findDelivery, startDelivery } from './queries/delivery.js';
import { insertLesson, insertLessonResponse } from './queries/lessons.js';
import { createLesson } from './endpoints/create-lesson/create-lesson.js';
import { getLessonHistory } from './endpoints/get-lesson-history/get-lesson-history.js';
import { submitResponse } from './endpoints/submit-response/submit-response.js';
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

const response = {
  answers: [
    { questionId: 'q1', choice: 'Steer less', text: '', confidence: 40 },
    {
      questionId: 'q2',
      text: 'It reacts to old data',
      confidence: 90,
    },
  ],
  level: 'About right' as const,
};

describe('LearningHarness', () => {
  test.afterEach(async ({ dbClient }) => {
    await dbClient.db.delete(lessons);
    await dbClient.db.delete(topics);
    await dbClient.db.delete(lessonDelivery);
  });

  test('takes a lesson from creation to quiz to feedback', async ({ dbClient, queueClient }) => {
    const c = (userId = 'test-learner') =>
      createMockContext<ContextWithUserId>({
        userId,
        databaseClient: dbClient,
        queueClient,
        emailClient: createMockEmailClient(),
      });

    await startDelivery(dbClient.db, 'test-learner', 'learner@example.com');
    const { lessonId, emailed } = await createLesson(c(), request);
    expect(emailed).toBe(true);

    const feedback = { overall: 'Good instinct.', byQuestion: { q2: 'Yes, and damping is next.' } };
    expect((await saveLessonFeedback(c(), { lessonId, feedback })).success).toBe(false);

    expect((await submitResponse(c(), lessonId, response)).status).toBe(204);
    expect((await saveLessonFeedback(c('someone-else'), { lessonId, feedback })).success).toBe(
      false
    );
    expect((await saveLessonFeedback(c(), { lessonId, feedback })).success).toBe(true);

    const history = await getLessonHistory(c(), { limit: 10 });
    expect(history.lessons).toHaveLength(1);
    expect(history.lessons[0]).toMatchObject({
      id: lessonId,
      decision: 'First lesson',
      emailed: true,
      response: { ...response, feedback },
    });
    expect((await getLessonHistory(c('someone-else'), { limit: 10 })).lessons).toEqual([]);
  });

  test('serves the website endpoints to the owner only', async ({ dbClient, queueClient }) => {
    const app = await createTestApp({ databaseClient: dbClient, queueClient });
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

    expect((await app.request(`/learning-harness${path}`)).status).toBe(401);
    expect((await call('someone-else', 'GET', path)).status).toBe(404);
    expect((await call('someone-else', 'POST', `${path}/response`, response)).status).toBe(404);
    expect(
      (await call('test-learner', 'POST', `${path}/response`, { answers: [response.answers[0]] }))
        .status
    ).toBe(400);
    const notKnown = {
      answers: response.answers.map(({ questionId }) => ({
        questionId,
        text: '',
        confidence: 0,
        notKnown: true,
      })),
    };
    expect((await call('test-learner', 'POST', `${path}/response`, notKnown)).status).toBe(400);

    const draft = { answers: [{ questionId: 'q1', confidence: 30 }], nextRequest: 'More' };
    expect((await call('someone-else', 'PUT', `${path}/draft`, draft)).status).toBe(404);
    expect((await call('test-learner', 'PUT', `${path}/draft`, draft)).status).toBe(204);
    expect(await (await call('test-learner', 'GET', path)).json()).toMatchObject({ draft });
    expect((await call('test-learner', 'POST', `${path}/response`, response)).status).toBe(204);
    expect((await call('test-learner', 'PUT', `${path}/draft`, draft)).status).toBe(409);
    expect(await (await call('test-learner', 'GET', path)).json()).not.toHaveProperty('draft');
    expect((await call('test-learner', 'POST', `${path}/response`, response)).status).toBe(409);

    const comment = (userId: string, body: unknown) =>
      call(userId, 'POST', `${path}/comments`, body);
    const unclear = { kind: 'unclear', blockIndex: 0, text: '' };
    expect((await comment('someone-else', unclear)).status).toBe(404);
    expect((await comment('test-learner', { ...unclear, blockIndex: 1 })).status).toBe(400);
    expect((await comment('test-learner', { kind: 'question', text: ' ' })).status).toBe(400);
    const commented = await comment('test-learner', unclear);
    expect(commented.status).toBe(201);
    expect(await commented.json()).toMatchObject({ comments: [unclear] });

    const list = await call('test-learner', 'GET', '/lessons?limit=5');
    expect(await list.json()).toMatchObject({ lessons: [{ id: lessonId, response }] });

    const preferences = {
      topics: 'Agent evaluation',
      avoid: 'Trivia',
      minutesPerLesson: 15,
      writingNotes: 'Short sentences',
    };
    const getPreferences = async (userId: string) =>
      (await call(userId, 'GET', '/preferences')).json();
    expect((await call('test-learner', 'PUT', '/preferences', preferences)).status).toBe(200);
    expect(await getPreferences('test-learner')).toEqual(preferences);

    await saveMapChange(dbClient.db, 'test-learner', {
      topics: [{ id: 'loops', name: 'Loops', summary: 'Loops', subject: 'Systems', area: 'Loops' }],
      addLinks: [],
      removeLinks: [],
      reason: '',
    });
    const putSubjects = (subjects: unknown) =>
      call('test-learner', 'PUT', '/subjects', { subjects });
    const getSubjects = async (userId: string) => (await call(userId, 'GET', '/subjects')).json();
    const chess = { name: 'Chess', lessonsPerWeek: 3 };
    const listed = [
      { ...chess, onMap: false, quizRequested: true },
      { name: 'Systems', lessonsPerWeek: 2, onMap: true, quizRequested: false },
    ];
    expect(await (await putSubjects([chess])).json()).toEqual({ subjects: listed });
    await call('test-learner', 'PUT', '/preferences', preferences);
    expect(await getSubjects('test-learner')).toEqual({ subjects: listed });
    expect(await getPreferences('test-learner')).toEqual(preferences);
    expect(await getSubjects('someone-else')).toEqual({ subjects: [] });
    expect((await putSubjects([chess, chess])).status).toBe(400);
    const tooMany = ['a', 'b', 'c'].map((name) => ({ name, lessonsPerWeek: 5 }));
    expect((await putSubjects(tooMany)).status).toBe(400);

    const place = (userId: string, subject: string) =>
      call(userId, 'POST', '/placement-quizzes', { subject });
    expect((await place('test-learner', 'Unknown')).status).toBe(404);
    expect((await place('someone-else', 'Systems')).status).toBe(404);
    expect((await place('test-learner', 'Systems')).status).toBe(202);
    expect(await getSubjects('test-learner')).toMatchObject({
      subjects: [{}, { name: 'Systems', quizRequested: true }],
    });
    expect(await getPreferences('someone-else')).toMatchObject({ topics: '' });
  });

  test('serves the topic map and takes requests for a topic', async ({ dbClient, queueClient }) => {
    const { db } = dbClient;
    const app = await createTestApp({ databaseClient: dbClient, queueClient });
    const call = async (userId: string, method: string, path = '', body?: unknown) =>
      app.request(`/learning-harness/map${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${await signJwt(userId)}`,
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    const update = (userId: string, body: unknown) => call(userId, 'PATCH', '/topics/loops', body);
    const { channel, lessonQueue } = queueClient;
    await channel.purgeQueue(lessonQueue);

    expect((await app.request('/learning-harness/map')).status).toBe(401);
    await saveMapChange(db, 'learner', {
      topics: ['loops', 'delays'].map((id) => ({
        id,
        name: id,
        summary: id,
        subject: 'Systems',
        area: 'Loops',
      })),
      addLinks: [{ from: 'loops', to: 'delays' }],
      removeLinks: [],
      reason: '',
    });
    expect(await (await call('learner', 'GET')).json()).toMatchObject({
      topics: [
        { id: 'loops', status: 'new', open: true, evidence: [] },
        { id: 'delays', status: 'new', open: false },
      ],
      links: [{ from: 'loops', to: 'delays' }],
    });
    expect(await (await call('someone-else', 'GET')).json()).toEqual({
      topics: [],
      links: [],
      units: [],
    });
    expect((await update('someone-else', { lessonRequested: true })).status).toBe(404);

    const requested = await update('learner', { lessonRequested: true });
    expect(await requested.json()).toMatchObject({ topics: [{ lessonRequested: true }, {}] });
    expect(await channel.get(lessonQueue, { noAck: true })).toBe(false);

    for (let i = 0; i < 2; i++) {
      const quizzed = await update('learner', { quizRequested: true });
      expect(await quizzed.json()).toMatchObject({ topics: [{ quizRequested: true }, {}] });
    }
    expect((await channel.checkQueue(lessonQueue)).messageCount).toBe(1);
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
    expect(await status('learner')).toEqual({
      status: 'on',
      sendTo: 'reader@example.com',
      lessonRequested: false,
    });
    const [stored] = await db.select().from(lessonDelivery);
    expect(stored.encryptedSendTo).not.toContain('reader');

    expect(await status('someone-else')).toEqual({ status: 'taken' });
    expect((await call('someone-else', 'PUT', 'theirs@example.com')).status).toBe(409);
    expect((await call('someone-else', 'DELETE')).status).toBe(204);
    expect(await findDelivery(db)).toMatchObject({
      userId: 'learner',
      sendTo: 'reader@example.com',
    });

    expect((await call('learner', 'PUT', 'new@example.com')).status).toBe(200);
    expect(await status('learner')).toEqual({
      status: 'on',
      sendTo: 'new@example.com',
      lessonRequested: false,
    });

    // Stopping keeps the place, so nobody else can take it
    await call('learner', 'DELETE');
    expect(await status('learner')).toEqual({ status: 'off' });
    expect((await call('someone-else', 'PUT', 'theirs@example.com')).status).toBe(409);
  });

  test('asks for an extra lesson once the latest quiz is answered', async ({
    dbClient,
    queueClient,
  }) => {
    const { db } = dbClient;
    const app = await createTestApp({ databaseClient: dbClient, queueClient });
    const ask = async (userId = 'learner') =>
      app.request('/learning-harness/lessons', {
        method: 'POST',
        headers: { Authorization: `Bearer ${await signJwt(userId)}` },
      });
    await db.delete(lessonDelivery);
    expect((await ask()).status).toBe(409);

    await startDelivery(db, 'learner', 'reader@example.com');
    const { id } = await insertLesson(db, {
      userId: 'learner',
      title: 'Loops',
      body: [],
      questions: [{ id: 'q1', prompt: 'Why?' }],
      decision: 'First',
    });
    expect((await ask('someone-else')).status).toBe(409);
    expect(await (await ask()).json()).toEqual({ error: 'Answer the latest quiz first' });
    expect((await findDelivery(db))?.lessonRequested).toBe(false);

    await insertLessonResponse(db, id, {
      answers: [{ questionId: 'q1', text: 'Delay', confidence: 80 }],
    });
    const { channel, lessonQueue } = queueClient;
    await channel.purgeQueue(lessonQueue);
    expect((await ask()).status).toBe(202);
    expect((await ask()).status).toBe(202);
    expect((await findDelivery(db))?.lessonRequested).toBe(true);
    expect((await channel.checkQueue(lessonQueue)).messageCount).toBe(1);
  });
});
