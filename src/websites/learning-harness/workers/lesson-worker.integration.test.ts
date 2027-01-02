import { vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { test, describe, expect } from '@test/fixtures.js';
import { createTestApp } from '@test/utils/app.js';
import { createMockEmailClient } from '@test/mocks/email.js';
import { signJwt } from '@core/utils/jwt.js';
import type { DatabaseClient } from '@core/database/client.js';
import {
  learnerPreferences,
  lessonDelivery,
  lessons,
  placementRequests,
  topics,
  units,
} from '@core/database/schema/index.js';
import type { Subject } from '@core/types/lesson.js';
import type { StructuredPrompt } from '@core/utils/claude-code-client.js';
import { CHECK_PROMPT, LessonCheck } from '../agent/check-lesson.js';
import { DRAW_PROMPT, LOOK_PROMPT } from '../agent/draw-diagram.js';
import { Marking, MARKING_PROMPT } from '../agent/mark-quizzes.js';
import { UNIT_PROMPT, UnitPlan } from '../agent/plan-unit.js';
import { Reply, REPLY_PROMPT } from '../agent/reply-to-comments.js';
import { LESSON_PROMPT, WrittenLesson } from '../agent/write-lesson.js';
import { PLACEMENT_PROMPT, PlacementQuiz } from '../agent/write-placement-quizzes.js';
import { TOPIC_QUIZ_PROMPT, TopicQuiz } from '../agent/write-topic-quizzes.js';
import {
  findDelivery,
  setExtraLessonRequested,
  startDelivery,
  stopDelivery,
} from '../queries/delivery.js';
import { insertComment } from '../queries/comments.js';
import {
  findLesson,
  findLessonHistory,
  insertLesson,
  insertLessonResponse,
} from '../queries/lessons.js';
import { findOpenPlacements, requestPlacement } from '../queries/placement.js';
import { findPreferences, upsertPreferences } from '../queries/preferences.js';
import {
  findStoredMap,
  requestQuiz,
  saveMapChange,
  setLessonRequested,
} from '../queries/topics.js';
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

const topic = (id: string) => ({ id, name: id, summary: id, area: 'Claims' });
const noChange = { topics: [], addLinks: [], removeLinks: [], reason: '' };
const startingMap = {
  ...noChange,
  topics: ['base-rates', 'selection'].map((id) => ({ ...topic(id), subject: 'Evidence' })),
  addLinks: [{ from: 'base-rates', to: 'selection' }],
};
const nextLesson: WrittenLesson = {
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
    unit?: UnitPlan;
    marks?: Marking['marks'];
    next?: WrittenLesson;
    quiz?: TopicQuiz;
    placement?: PlacementQuiz;
    replies?: Reply['replies'];
    checks?: LessonCheck[];
    svgs?: string[];
    looks?: string[][];
  } = {}
) {
  const replies = new Map<string, unknown>([
    [REPLY_PROMPT, { replies: output.replies ?? [] }],
    [MARKING_PROMPT, { marks: output.marks ?? [] }],
    [UNIT_PROMPT, output.unit ?? unitPlan],
    [LESSON_PROMPT, output.next ?? nextLesson],
    [TOPIC_QUIZ_PROMPT, output.quiz],
    [PLACEMENT_PROMPT, output.placement],
  ]);
  const checks = [...(output.checks ?? [])];
  const svgs = [...(output.svgs ?? [])];
  const looks = [...(output.looks ?? [])];
  const answer = (system: string) => {
    if (system === CHECK_PROMPT) return checks.shift() ?? { problems: [], sources: [] };
    if (system === DRAW_PROMPT) return { svg: svgs.shift(), caption: 'Common, then rare' };
    if (system === LOOK_PROMPT) return { problems: looks.shift() ?? [] };
    return replies.get(system);
  };
  const generate = vi.fn(async ({ system }: StructuredPrompt<never>) => answer(system));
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
    .values({ ...lesson, subject: 'Evidence', userId: owner, createdUtc })
    .returning();
  return row.id;
}

const learn = ({ db }: DatabaseClient, subjects: Subject[]) =>
  upsertPreferences(db, userId, { topics: '', avoid: '', minutesPerLesson: 10, subjects });

const findMap = async ({ db }: DatabaseClient) => toTopicMap(await findStoredMap(db, userId));

describe('processLessonJob', () => {
  test.beforeEach(async ({ dbClient }) => {
    await startDelivery(dbClient.db, userId, 'reader@example.com');
    await saveMapChange(dbClient.db, userId, startingMap);
    await learn(dbClient, [{ name: 'Evidence', lessonsPerWeek: 7 }]);
  });

  test.afterEach(async ({ dbClient }) => {
    await dbClient.db.delete(lessons);
    await dbClient.db.delete(topics);
    await dbClient.db.delete(units);
    await dbClient.db.delete(lessonDelivery);
    await dbClient.db.delete(learnerPreferences);
    await dbClient.db.delete(placementRequests);
  });

  test('marks quizzes onto the map, then emails the next lesson', async ({ dbClient }) => {
    const { db } = dbClient;
    const older = await storeLesson(dbClient, daysAgo(2));
    const newer = await storeLesson(dbClient, daysAgo(1));
    const someoneElses = await storeLesson(dbClient, daysAgo(1), 'someone-else');
    await insertLessonResponse(db, older, { answers });
    await insertLessonResponse(db, newer, { answers });
    await insertLessonResponse(db, someoneElses, { answers });

    const { generator, promptsFor } = tutor({
      marks: [older, newer, someoneElses].map((id) => mark(id)),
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

    expect(promptsFor(LESSON_PROMPT)).toMatchObject([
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
        lessons: [{ id: newer, response: { answers } }, { id: older }],
      },
    ]);

    const [latest, second, third] = await findLessonHistory(db, userId, 10);
    expect(latest.lesson).toMatchObject({
      decision: 'Builds on the last answer',
      topicId: 'base-rates',
      subject: 'Evidence',
      purpose: 'review',
      questions: [{ topicIds: ['base-rates'], rightAnswer: 'It is rare to begin with' }],
      mapChange: { reason: 'Confuses the two' },
    });
    expect(latest.lesson.writtenBy).toMatch(/prompt-v\d+$/);
    expect(latest.lesson.emailedUtc).not.toBeNull();
    expect(second.response?.feedback).toEqual(mark(newer).feedback);
    expect(third.response?.feedback).toEqual(mark(older).feedback);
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

  test('replies to comments, corrects the lesson and keeps writing notes', async ({ dbClient }) => {
    const { db } = dbClient;
    const lessonId = await storeLesson(dbClient, new Date());
    await insertComment(db, { lessonId, kind: 'problem', blockIndex: 0, text: 'That is wrong' });
    await insertComment(db, { lessonId, kind: 'problem', text: 'Too much jargon' });
    const [wrong, jargon] = (await findLesson(db, lessonId))!.comments;

    const { generator, promptsFor } = tutor({
      replies: [
        {
          commentId: wrong.id,
          reply: 'You are right.',
          corrections: [
            { blockIndex: 0, text: 'Start from the base rate.' },
            { blockIndex: 7, text: 'Dropped' },
          ],
        },
        { commentId: jargon.id, reply: 'Noted.', corrections: [], writingNote: 'Avoid\njargon' },
        { commentId: 'made-up', reply: 'Dropped', corrections: [], writingNote: 'Dropped' },
      ],
    });
    await processLessonJob(dbClient, createMockEmailClient(), generator);
    await processLessonJob(dbClient, createMockEmailClient(), generator);

    expect(promptsFor(REPLY_PROMPT)).toMatchObject([
      { commentIds: [wrong.id, jargon.id], lesson: { id: lessonId } },
    ]);
    const { lesson: corrected, comments } = (await findLesson(db, lessonId))!;
    expect(corrected.body).toEqual([{ type: 'p', text: 'Start from the base rate.' }]);
    expect(comments).toMatchObject([
      {
        reply: 'You are right.',
        corrections: [{ blockIndex: 0, was: 'Start from how common the thing is.' }],
      },
      { reply: 'Noted.', corrections: [] },
    ]);
    expect(await findPreferences(db, userId)).toMatchObject({
      writingNotes: 'Avoid jargon',
      subjects: [{ name: 'Evidence' }],
    });
  });

  test('has a second reader check each lesson, and rewrites it once', async ({ dbClient }) => {
    const sources = [{ title: 'Base rates', url: 'https://example.com/base-rates' }];
    const run = async (checks: LessonCheck[]) => {
      await dbClient.db.delete(lessons);
      const tutoring = tutor({ checks });
      const emailClient = createMockEmailClient();
      await processLessonJob(dbClient, emailClient, tutoring.generator);
      const [{ lesson }] = await findLessonHistory(dbClient.db, userId, 1);
      return {
        ...tutoring,
        check: lesson.check,
        html: vi.mocked(emailClient.sendHtmlEmail).mock.calls[0][0].html,
      };
    };

    const passed = await run([{ problems: [], sources }]);
    expect(passed.promptsFor(CHECK_PROMPT)).toMatchObject([
      { words: 18, topics: [{ name: 'base-rates' }], earlierLessons: [] },
    ]);
    expect(passed.promptsFor(LESSON_PROMPT)).toHaveLength(1);
    expect(passed.check).toEqual({ problems: [], sources });

    const fixed = await run([{ problems: ['Wrong date'], sources: [] }]);
    expect(fixed.promptsFor(LESSON_PROMPT)).toMatchObject([
      {},
      { rejected: { lesson: { title: 'Base rates' }, problems: ['Wrong date'] } },
    ]);
    expect(fixed.check).toEqual({ problems: [], sources: [], rewrittenFor: ['Wrong date'] });
    expect(fixed.html).not.toContain('found problems');

    const unfixed = await run([
      { problems: ['Wrong date'], sources: [] },
      { problems: ['Still wrong'], sources: [] },
    ]);
    expect(unfixed.promptsFor(LESSON_PROMPT)).toHaveLength(2);
    expect(unfixed.check?.problems).toEqual(['Still wrong']);
    expect(unfixed.html).toContain('Still wrong');
  });

  test('draws a diagram, and redraws it until it looks right', async ({ dbClient }) => {
    const { db } = dbClient;
    const svg = '<svg viewBox="0 0 600 300"><circle cx="300" cy="150" r="90" /></svg>';
    const next = {
      ...nextLesson,
      lesson: { ...nextLesson.lesson, diagram: { afterBlock: 0, shows: 'Two bars' } },
    };
    const run = async (output: Parameters<typeof tutor>[0]) => {
      await db.delete(lessons);
      const tutoring = tutor({ next, ...output });
      const emailClient = createMockEmailClient();
      expect(await processLessonJob(dbClient, emailClient, tutoring.generator)).toBe('delivered');
      const [{ lesson }] = await findLessonHistory(db, userId, 1);
      return { ...tutoring, lesson, email: vi.mocked(emailClient.sendHtmlEmail).mock.calls[0][0] };
    };

    const drawn = await run({ svgs: ['<svg', svg, svg], looks: [['A label is cut off']] });
    expect(drawn.promptsFor(DRAW_PROMPT)).toMatchObject([
      { shows: 'Two bars', follows: lesson.body[0].text },
      { rejected: { problems: [expect.stringContaining('could not be drawn')] } },
      { rejected: { problems: ['A label is cut off'] } },
    ]);
    const png = expect.stringMatching(/^iVBOR/);
    expect(drawn.generate).toHaveBeenCalledWith(expect.objectContaining({ images: [png] }));
    expect(drawn.lesson.body).toEqual([
      lesson.body[0],
      { type: 'diagram', text: 'Common, then rare', png },
    ]);
    expect(drawn.email.html).toContain('<img src="cid:diagram-1.png"');
    expect(drawn.email.images).toMatchObject([{ filename: 'diagram-1.png' }]);

    const lessonId = drawn.lesson.id;
    await insertComment(db, { lessonId, kind: 'problem', blockIndex: 0, text: 'Wrong' });
    const [comment] = (await findLesson(db, lessonId))!.comments;
    const reply = (blockIndex: number) =>
      tutor({
        replies: [
          { commentId: comment.id, reply: 'Yes', corrections: [{ blockIndex, text: 'Right' }] },
        ],
      });
    const replying = reply(0);
    await processLessonJob(dbClient, createMockEmailClient(), replying.generator);
    expect(JSON.stringify(replying.promptsFor(REPLY_PROMPT))).not.toContain('iVBOR');
    expect((await findLesson(db, lessonId))!.lesson.body).toEqual([
      { type: 'p', text: 'Right' },
      { type: 'diagram', text: 'Common, then rare', png },
    ]);

    const bad = [['Bad'], ['Bad'], ['Bad']];
    const dropped = await run({ svgs: [svg, svg, svg, svg], looks: bad });
    expect(dropped.promptsFor(DRAW_PROMPT)).toHaveLength(3);
    expect(dropped.lesson.body).toEqual(lesson.body);
    expect(dropped.email.images).toEqual([]);
  });

  test('ends a unit with its task, then plans the next', async ({ dbClient }) => {
    const { db } = dbClient;
    const run = async (tutoring: ReturnType<typeof tutor>) => {
      // Moves each back a day, so they keep their order
      await db.update(lessons).set({ createdUtc: sql`${lessons.createdUtc} - interval '1 day'` });
      return processLessonJob(dbClient, createMockEmailClient(), tutoring.generator);
    };
    const unit = { ...unitPlan.unit, topicIds: ['base-rates'] };
    const first = tutor({ unit: { unit, mapChange: noChange } });
    await run(first);
    expect(first.promptsFor(LESSON_PROMPT)).toMatchObject([
      { plan: { purpose: 'new-topic', topicIds: ['base-rates'], subject: 'Evidence' } },
    ]);

    const [{ lesson: taught }] = await findLessonHistory(db, userId, 1);
    await insertLessonResponse(db, taught.id, { answers });
    const second = tutor({ marks: [mark(taught.id)] });
    await run(second);
    expect(second.promptsFor(UNIT_PROMPT)).toEqual([]);
    expect(second.promptsFor(LESSON_PROMPT)).toMatchObject([
      { plan: { purpose: 'apply', topicIds: ['base-rates'], finishesUnitId: expect.any(String) } },
    ]);
    expect((await findMap(dbClient)).units).toEqual([]);

    const third = tutor();
    await run(third);
    expect(third.promptsFor(UNIT_PROMPT)).toMatchObject([
      { finishedUnits: [{ name: unit.name, task: unit.task }] },
    ]);
    expect((await findMap(dbClient)).units).toMatchObject([
      { subject: 'Evidence', topicIds: ['selection'] },
    ]);
  });

  test('plans a unit for a subject the learner has added', async ({ dbClient }) => {
    await learn(dbClient, [
      { name: 'Evidence', lessonsPerWeek: 3 },
      { name: 'Chess', lessonsPerWeek: 4 },
    ]);
    const { generator, promptsFor } = tutor({
      unit: {
        unit: { ...unitPlan.unit, topicIds: ['forks'] },
        mapChange: { ...noChange, topics: [topic('forks')] },
      },
    });
    await processLessonJob(dbClient, createMockEmailClient(), generator);

    expect(promptsFor(UNIT_PROMPT)).toMatchObject([
      { subject: 'Chess', size: 'three to five topics' },
    ]);
    expect(promptsFor(LESSON_PROMPT)).toMatchObject([
      { plan: { subject: 'Chess', topicIds: ['forks'] } },
    ]);
    const { topics: onMap, units } = await findMap(dbClient);
    expect(onMap.find(({ id }) => id === 'forks')?.subject).toBe('Chess');
    expect(units).toMatchObject([{ subject: 'Chess', topicIds: ['forks'] }]);
  });

  test('places the learner in two rounds before teaching a subject', async ({ dbClient }) => {
    const { db } = dbClient;
    await learn(dbClient, [
      { name: 'Evidence', lessonsPerWeek: 7 },
      { name: 'Maths', lessonsPerWeek: 7 },
    ]);
    await requestPlacement(db, userId, ['Maths', 'Removed since']);
    const question = { prompt: 'Why?', rightAnswer: 'Because' };
    const placement: PlacementQuiz = {
      title: 'Maths',
      decision: 'From easy to hard',
      questions: [
        { ...question, id: 'q1', topicIds: ['algebra', 'calculus', 'not-on-the-map'] },
        { ...question, id: 'q2', topicIds: ['tensors'] },
      ],
      mapChange: { ...noChange, topics: ['algebra', 'calculus', 'tensors'].map(topic) },
    };
    const first = tutor({ placement });
    await processLessonJob(dbClient, createMockEmailClient(), first.generator);

    expect(first.promptsFor(PLACEMENT_PROMPT)).toMatchObject([
      { subject: 'Maths', round: 1, map: { topics: [], topicsInOtherSubjects: [{}, {}] } },
    ]);
    expect(first.promptsFor(LESSON_PROMPT)).toMatchObject([{ plan: { subject: 'Evidence' } }]);
    expect(await db.select().from(placementRequests)).toEqual([]);
    const [{ subject, round, quiz }] = await findOpenPlacements(db, userId);
    expect({ subject, round }).toEqual({ subject: 'Maths', round: 1 });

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
      placement: { ...placement, mapChange: noChange },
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

    const maths = (await findMap(dbClient)).topics.filter((t) => t.subject === 'Maths');
    expect(Object.fromEntries(maths.map(({ id, status }) => [id, status]))).toEqual({
      algebra: 'ready',
      calculus: 'learning',
      tensors: 'new',
    });
    expect(second.promptsFor(PLACEMENT_PROMPT)).toMatchObject([
      { round: 2, earlierQuizzes: [{ id: quiz!.id, response: { answers: [{}, {}] } }] },
    ]);
    const [followUp] = await findOpenPlacements(db, userId);
    expect(followUp).toMatchObject({ subject: 'Maths', round: 2 });

    await insertLessonResponse(db, followUp.quiz!.id, { answers });
    const third = tutor({
      marks: [{ lessonId: followUp.quiz!.id, feedback: mark('').feedback, evidence: [] }],
    });
    await processLessonJob(dbClient, createMockEmailClient(), third.generator);
    expect(third.promptsFor(PLACEMENT_PROMPT)).toEqual([]);
    expect(await findOpenPlacements(db, userId)).toEqual([]);
  });

  test('sends two lessons on a day when the week has more than seven', async ({ dbClient }) => {
    await learn(dbClient, [
      { name: 'Evidence', lessonsPerWeek: 7 },
      { name: 'Chess', lessonsPerWeek: 7 },
    ]);
    const emailClient = createMockEmailClient();
    const { generator, promptsFor } = tutor();
    const run = () => processLessonJob(dbClient, emailClient, generator);
    expect(await run()).toBe('delivered');
    expect(emailClient.sendHtmlEmail).toHaveBeenCalledTimes(2);
    expect(promptsFor(LESSON_PROMPT).map(({ plan }) => plan.subject)).toEqual([
      'Evidence',
      'Chess',
    ]);
    expect(await run()).toBe('nothing-due');
  });

  test('sends nothing while every subject is paused', async ({ dbClient }) => {
    await learn(dbClient, [{ name: 'Evidence', lessonsPerWeek: 0 }]);
    await setExtraLessonRequested(dbClient.db, userId, true);
    const { generator, generate } = tutor();
    expect(await processLessonJob(dbClient, createMockEmailClient(), generator)).toBe(
      'nothing-due'
    );
    expect(generate).not.toHaveBeenCalled();
    expect((await findDelivery(dbClient.db))?.lessonRequested).toBe(false);
  });

  test('sends one lesson a day and waits after three unanswered', async ({ dbClient }) => {
    const { generator, promptsFor } = tutor();
    const run = () => processLessonJob(dbClient, createMockEmailClient(), generator);

    await insertLesson(dbClient.db, { ...lesson, userId });
    expect(await run()).toBe('nothing-due');

    await dbClient.db.delete(lessons);
    const [oldest] = await Promise.all([3, 2, 1].map((d) => storeLesson(dbClient, daysAgo(d))));
    await insertLesson(dbClient.db, { ...lesson, userId, kind: 'quiz', body: [] });
    expect(await run()).toBe('waiting-for-answers');
    expect(promptsFor(LESSON_PROMPT)).toEqual([]);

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
    expect(await run()).toBe('nothing-due');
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
    expect(await processLessonJob(dbClient, emailClient, first.generator)).toBe('nothing-due');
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
