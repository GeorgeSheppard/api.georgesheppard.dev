import { vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { test, describe, expect } from '@test/fixtures.js';
import { createTestApp } from '@test/utils/app.js';
import { createMockEmailClient } from '@test/mocks/email.js';
import { signJwt } from '@core/utils/jwt.js';
import type { DatabaseClient } from '@core/database/client.js';
import {
  learnerPreferences,
  lessonDelivery,
  lessonResponses,
  lessons,
  placementRequests,
  topics,
  units,
} from '@core/database/schema/index.js';
import type { StructuredPrompt } from '@core/utils/claude-code-client.js';
import {
  DRAFT_MAP_PROMPT,
  DraftMap,
  Marking,
  MARKING_PROMPT,
  NEXT_LESSON_PROMPT,
  NextLesson,
  PLACEMENT_PROMPT,
  PlacementQuiz,
  TOPIC_QUIZ_PROMPT,
  TopicQuiz,
  UNIT_PROMPT,
  UnitPlan,
} from '../agent/prompt.js';
import { setExtraLessonRequested, startDelivery, stopDelivery } from '../queries/delivery.js';
import { findLessonHistory, insertLesson, insertLessonResponse } from '../queries/lessons.js';
import { findOpenPlacements, requestPlacement } from '../queries/placement.js';
import { upsertPreferences } from '../queries/preferences.js';
import { findStoredMap, requestQuiz, setLessonRequested } from '../queries/topics.js';
import { toTopicMap } from '../utils/topic-map.js';
import { processLessonJob } from './lesson-worker.js';

const userId = 'test-learner';
const lesson = {
  title: 'Base rates',
  body: [{ type: 'p' as const, text: 'Start from how common the thing is.' }],
  questions: [{ id: 'q1', prompt: 'Why?' }],
  decision: 'Builds on the last answer',
};
const answers = [{ questionId: 'q1', text: 'Chance', confidence: 90 }];
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

const topic = (id: string) => ({ id, name: id, summary: id, area: 'Evidence' });
const draft: DraftMap = {
  topics: [topic('base-rates'), topic('selection')],
  links: [{ from: 'base-rates', to: 'selection' }],
};
const noChange = { topics: [], addLinks: [], removeLinks: [], reason: '' };
const nextLesson: NextLesson = {
  lesson: {
    ...lesson,
    topicId: 'base-rates',
    openingQuestions: ['What did you learn last time?', 'What will matter most?'],
    questions: [
      {
        ...lesson.questions[0],
        topicIds: ['base-rates', 'not-on-the-map'],
        rightAnswer: 'It is rare to begin with',
      },
    ],
  },
  mapChange: noChange,
};
const unitPlan: UnitPlan = {
  unit: {
    name: 'Weigh the evidence',
    outcome: 'Judge a claim',
    task: 'Judge one from your work',
    topicIds: ['base-rates', 'selection', 'not-on-the-map'],
  },
  mapChange: noChange,
};
const mark = (lessonId: string, result: 'right' | 'wrong' = 'right'): Marking['marks'][number] => ({
  lessonId,
  feedback: { overall: 'Good start', byQuestion: { q1: 'And selection?' } },
  evidence: [
    { questionId: 'q1', topicId: 'base-rates', result, note: 'You weighed how common it is' },
    { questionId: 'q1', topicId: 'not-on-the-map', result, note: 'Dropped' },
    { questionId: 'q9', topicId: 'base-rates', result, note: 'Dropped' },
  ],
});

function tutor(
  output: {
    draft?: DraftMap;
    unit?: UnitPlan;
    marks?: Marking['marks'];
    next?: NextLesson;
    quiz?: TopicQuiz;
    placement?: PlacementQuiz;
  } = {}
) {
  const replies = new Map<string, unknown>([
    [DRAFT_MAP_PROMPT, output.draft ?? draft],
    [MARKING_PROMPT, { marks: output.marks ?? [] }],
    [UNIT_PROMPT, output.unit ?? unitPlan],
    [NEXT_LESSON_PROMPT, output.next ?? nextLesson],
    [TOPIC_QUIZ_PROMPT, output.quiz],
    [PLACEMENT_PROMPT, output.placement],
  ]);
  const generate = vi.fn(async ({ system }: StructuredPrompt<never>) => replies.get(system));
  const promptsFor = (system: string) =>
    generate.mock.calls
      .filter(([request]) => request.system === system)
      .map(([{ prompt }]) => JSON.parse(prompt));
  return { generator: { generate: generate as never }, generate, promptsFor };
}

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

const findMap = async ({ db }: DatabaseClient) => toTopicMap(await findStoredMap(db, userId));

describe('processLessonJob', () => {
  test.beforeEach(({ dbClient }) => startDelivery(dbClient.db, userId, 'reader@example.com'));

  test.afterEach(async ({ dbClient }) => {
    await dbClient.db.delete(lessons);
    await dbClient.db.delete(topics);
    await dbClient.db.delete(units);
    await dbClient.db.delete(lessonDelivery);
  });

  test('drafts the map, marks quizzes onto it, then emails the next lesson', async ({
    dbClient,
  }) => {
    const { db } = dbClient;
    const marked = await storeLesson(dbClient, daysAgo(2));
    const unmarked = await storeLesson(dbClient, daysAgo(1));
    const someoneElses = await storeLesson(dbClient, daysAgo(1), 'someone-else');
    const earlier = { overall: 'Earlier feedback', byQuestion: {} };
    await insertLessonResponse(db, marked, { answers });
    await db.update(lessonResponses).set({ feedback: earlier });
    await insertLessonResponse(db, unmarked, { answers });
    await insertLessonResponse(db, someoneElses, { answers });

    const { generator, promptsFor } = tutor({
      marks: [marked, unmarked, someoneElses].map((id) => mark(id)),
      next: {
        ...nextLesson,
        mapChange: {
          ...noChange,
          topics: [topic('regression')],
          addLinks: [{ from: 'base-rates', to: 'regression' }],
          reason: 'Confuses the two',
        },
      },
    });
    const emailClient = createMockEmailClient();

    expect(await processLessonJob(dbClient, emailClient, generator)).toBe('delivered');
    expect(emailClient.sendHtmlEmail).toHaveBeenCalledOnce();

    expect(promptsFor(NEXT_LESSON_PROMPT)).toMatchObject([
      {
        plan: { purpose: 'review', reviewTopicIds: ['base-rates'] },
        preferences: { minutesPerLesson: 10 },
        map: {
          topics: [
            { id: 'base-rates', status: 'ready' },
            { id: 'selection', status: 'new', open: true },
          ],
          units: [],
        },
        lessons: [{ id: unmarked, response: { answers } }, { id: marked }],
      },
    ]);

    const [latest, second, third] = await findLessonHistory(db, userId, 10);
    expect(latest.lesson).toMatchObject({
      decision: 'Builds on the last answer',
      topicId: 'base-rates',
      purpose: 'review',
      questions: [{ topicIds: ['base-rates'], rightAnswer: 'It is rare to begin with' }],
      mapChange: { reason: 'Confuses the two' },
    });
    expect(latest.lesson.writtenBy).toMatch(/prompt-v\d+$/);
    expect(latest.lesson.emailedUtc).not.toBeNull();
    expect(second.response?.feedback).toEqual(mark(unmarked).feedback);
    expect(third.response?.feedback).toEqual(earlier);
    const [other] = await findLessonHistory(db, 'someone-else', 1);
    expect(other.response?.feedback).toBeNull();

    const map = await findMap(dbClient);
    expect(map.topics.map(({ id }) => id).sort()).toEqual([
      'base-rates',
      'regression',
      'selection',
    ]);
    expect(map.links).toHaveLength(2);
    expect(map.topics.find(({ id }) => id === 'base-rates')?.evidence).toMatchObject([
      { result: 'right', confidence: 90 },
      { result: 'right', confidence: 90 },
    ]);
  });

  test('ends a unit with its task, then plans the next', async ({ dbClient }) => {
    const { db } = dbClient;
    const run = async (tutoring: ReturnType<typeof tutor>) => {
      await db.update(lessons).set({ createdUtc: daysAgo(2) });
      return processLessonJob(dbClient, createMockEmailClient(), tutoring.generator);
    };
    const unit = { ...unitPlan.unit, topicIds: ['base-rates'] };
    const first = tutor({ unit: { unit, mapChange: noChange } });
    await run(first);
    expect(first.promptsFor(NEXT_LESSON_PROMPT)).toMatchObject([
      { plan: { purpose: 'new-topic', topicIds: ['base-rates'], subject: 'Evidence' } },
    ]);

    const [{ lesson: taught }] = await findLessonHistory(db, userId, 1);
    await insertLessonResponse(db, taught.id, { answers });
    const second = tutor({ marks: [mark(taught.id)] });
    await run(second);
    expect(second.promptsFor(UNIT_PROMPT)).toEqual([]);
    expect(second.promptsFor(NEXT_LESSON_PROMPT)).toMatchObject([
      { plan: { purpose: 'apply', topicIds: ['base-rates'], finishesUnitId: expect.any(String) } },
    ]);
    expect((await findMap(dbClient)).units).toEqual([]);

    const third = tutor();
    await run(third);
    expect(third.promptsFor(UNIT_PROMPT)).toMatchObject([
      { finishedUnits: [{ name: unit.name, task: unit.task }] },
    ]);
    expect((await findMap(dbClient)).units).toMatchObject([
      { area: 'Evidence', topicIds: ['selection'] },
    ]);
  });

  test('plans a unit for a subject the learner has added', async ({ dbClient }) => {
    const { db } = dbClient;
    await upsertPreferences(db, userId, {
      topics: '',
      avoid: '',
      minutesPerLesson: 10,
      subjects: [
        { name: 'Evidence', frequency: 'rarely' },
        { name: 'Chess', frequency: 'often' },
      ],
    });
    const { generator, promptsFor } = tutor({
      unit: {
        unit: { ...unitPlan.unit, topicIds: ['forks'] },
        mapChange: { ...noChange, topics: [topic('forks')] },
      },
    });
    await processLessonJob(dbClient, createMockEmailClient(), generator);
    await db.delete(learnerPreferences);

    expect(promptsFor(UNIT_PROMPT)).toMatchObject([
      { subject: 'Chess', size: 'three to five topics' },
    ]);
    expect(promptsFor(NEXT_LESSON_PROMPT)).toMatchObject([
      { plan: { subject: 'Chess', topicIds: ['forks'] } },
    ]);
    const { topics: onMap, units } = await findMap(dbClient);
    expect(onMap.find(({ id }) => id === 'forks')?.area).toBe('Chess');
    expect(units).toMatchObject([{ area: 'Chess', topicIds: ['forks'] }]);
  });

  test('places the learner in a subject before teaching it', async ({ dbClient }) => {
    const { db } = dbClient;
    await upsertPreferences(db, userId, {
      topics: '',
      avoid: '',
      minutesPerLesson: 10,
      subjects: [
        { name: 'Evidence', frequency: 'rarely' },
        { name: 'Maths', frequency: 'often', background: 'Physics degree, years ago' },
      ],
    });
    await requestPlacement(db, userId, ['Maths', 'Removed since']);
    const question = { prompt: 'Why?', rightAnswer: 'Because' };
    const first = tutor({
      placement: {
        title: 'Maths',
        decision: 'Expects good foundations',
        questions: [
          { ...question, id: 'q1', topicIds: ['algebra', 'calculus', 'not-on-the-map'] },
          { ...question, id: 'q2', topicIds: ['tensors'] },
        ],
        mapChange: { ...noChange, topics: ['algebra', 'calculus', 'tensors'].map(topic) },
      },
    });
    await processLessonJob(dbClient, createMockEmailClient(), first.generator);

    expect(first.promptsFor(PLACEMENT_PROMPT)).toMatchObject([
      { subject: 'Maths', preferences: { subjects: [{}, { background: expect.any(String) }] } },
    ]);
    expect(first.promptsFor(NEXT_LESSON_PROMPT)).toMatchObject([{ plan: { subject: 'Evidence' } }]);
    expect(await db.select().from(placementRequests)).toEqual([]);
    const [{ subject, quiz }] = await findOpenPlacements(db, userId);
    expect(subject).toBe('Maths');

    // Answered after it has dropped out of the recent lessons
    await db
      .update(lessons)
      .set({ createdUtc: daysAgo(60) })
      .where(eq(lessons.id, quiz!.id));
    await Promise.all(Array.from({ length: 20 }, (_, i) => storeLesson(dbClient, daysAgo(i + 2))));
    await insertLessonResponse(db, quiz!.id, {
      answers: [
        { questionId: 'q1', text: 'Worked out', confidence: 80 },
        { questionId: 'q2', text: '', confidence: 0, notKnown: true },
      ],
    });
    const evidence = (questionId: string, topicId: string, result: 'right' | 'wrong') => ({
      questionId,
      topicId,
      result,
      note: 'Noted',
    });
    const second = tutor({
      marks: [
        {
          lessonId: quiz!.id,
          feedback: { overall: 'Good', byQuestion: {} },
          evidence: [
            evidence('q1', 'algebra', 'right'),
            evidence('q1', 'calculus', 'wrong'),
            evidence('q2', 'tensors', 'wrong'),
          ],
        },
      ],
    });
    await processLessonJob(dbClient, createMockEmailClient(), second.generator);
    await db.delete(learnerPreferences);

    const maths = (await findMap(dbClient)).topics.filter(({ area }) => area === 'Maths');
    expect(Object.fromEntries(maths.map(({ id, status }) => [id, status]))).toEqual({
      algebra: 'ready',
      calculus: 'learning',
      tensors: 'new',
    });
  });

  test('sends one lesson a day and waits after three unanswered', async ({ dbClient }) => {
    const { generator, promptsFor } = tutor();
    const run = () => processLessonJob(dbClient, createMockEmailClient(), generator);

    await insertLesson(dbClient.db, { ...lesson, userId });
    expect(await run()).toBe('already-sent');

    await dbClient.db.delete(lessons);
    const [oldest] = await Promise.all([3, 2, 1].map((d) => storeLesson(dbClient, daysAgo(d))));
    await insertLesson(dbClient.db, { ...lesson, userId, kind: 'quiz', body: [] });
    expect(await run()).toBe('waiting-for-answers');
    expect(promptsFor(NEXT_LESSON_PROMPT)).toEqual([]);
    expect(promptsFor(DRAFT_MAP_PROMPT)).toHaveLength(1);

    await insertLessonResponse(dbClient.db, oldest, { answers });
    await stopDelivery(dbClient.db, userId);
    expect(await run()).toBe('turned-off');
    await startDelivery(dbClient.db, userId, 'reader@example.com');
    expect(await run()).toBe('delivered');
  });

  test('writes one extra lesson when asked', async ({ dbClient }) => {
    const { db } = dbClient;
    await insertLesson(db, { ...lesson, userId });
    const run = () => processLessonJob(dbClient, createMockEmailClient(), tutor().generator);
    await setExtraLessonRequested(db, userId, true);
    expect(await run()).toBe('delivered');
    expect(await run()).toBe('already-sent');
  });

  test('writes a requested quiz and judges it like any other', async ({ dbClient }) => {
    const { db } = dbClient;
    await insertLesson(db, { ...lesson, userId });
    await processLessonJob(dbClient, createMockEmailClient(), tutor().generator);
    await requestQuiz(db, userId, 'base-rates');

    const { title, questions, decision } = lesson;
    const emailClient = createMockEmailClient();
    const first = tutor({
      quiz: {
        title,
        questions: questions.map((question) => ({
          ...question,
          rightAnswer: 'Common things are common',
        })),
        decision,
      },
    });
    expect(await processLessonJob(dbClient, emailClient, first.generator)).toBe('already-sent');
    expect(emailClient.sendHtmlEmail).not.toHaveBeenCalled();

    const [requested] = (await findMap(dbClient)).topics;
    expect(requested).toMatchObject({ quizRequested: false, status: 'new' });
    const quizId = requested.openQuizId!;
    await insertLessonResponse(db, quizId, { answers });
    await processLessonJob(dbClient, emailClient, tutor({ marks: [mark(quizId)] }).generator);

    const [answered] = (await findMap(dbClient)).topics;
    expect(answered).toMatchObject({
      status: 'ready',
      openQuizId: undefined,
      evidence: [{ lessonId: quizId, result: 'right' }],
    });
  });

  test('clears a lesson request once it is taught, and survives an unknown topic', async ({
    dbClient,
  }) => {
    const { db } = dbClient;
    await insertLesson(db, { ...lesson, userId });
    await processLessonJob(dbClient, createMockEmailClient(), tutor().generator);
    await setLessonRequested(db, userId, 'selection', true);
    await setLessonRequested(db, userId, 'base-rates', true);
    const requested = async () =>
      (await findMap(dbClient)).topics.filter((t) => t.lessonRequested).map(({ id }) => id);
    expect(await requested()).toEqual(['base-rates']);

    const deliver = async (topicId: string) => {
      await db
        .update(lessons)
        .set({ createdUtc: daysAgo(2) })
        .where(eq(lessons.userId, userId));
      return processLessonJob(
        dbClient,
        createMockEmailClient(),
        tutor({ next: { ...nextLesson, lesson: { ...nextLesson.lesson, topicId } } }).generator
      );
    };
    expect(await deliver('made-up')).toBe('delivered');
    expect(await requested()).toEqual(['base-rates']);
    expect(await deliver('base-rates')).toBe('delivered');
    expect(await requested()).toEqual([]);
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
