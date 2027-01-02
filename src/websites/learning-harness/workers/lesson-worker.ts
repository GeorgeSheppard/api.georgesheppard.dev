import { config } from '@config/index.js';
import type { DatabaseClient } from '@core/database/client.js';
import { logger } from '@core/telemetry/logger.js';
import type { MapChange, Subject } from '@core/types/lesson.js';
import type { StructuredGenerator } from '@core/utils/claude-code-client.js';
import type { EmailClient } from '@core/utils/mailgun.js';
import { illustrate } from '../agent/draw-diagram.js';
import {
  buildCheckPrompt,
  buildMarkingPrompt,
  buildNextLessonPrompt,
  buildPlacementPrompt,
  buildReplyPrompt,
  buildTopicQuizPrompt,
  buildUnitPrompt,
  CHECK_PROMPT,
  LESSON_MODEL,
  LessonCheckSchema,
  MARKING_PROMPT,
  MarkingSchema,
  NEXT_LESSON_PROMPT,
  NextLesson,
  NextLessonSchema,
  PLACEMENT_PROMPT,
  PlacementQuizSchema,
  PROMPT_VERSION,
  REPLY_PROMPT,
  ReplySchema,
  TOPIC_QUIZ_PROMPT,
  TopicQuizSchema,
  UNIT_PROMPT,
  UnitPlanSchema,
} from '../agent/prompt.js';
import {
  DEFAULT_PREFERENCES,
  Preferences,
  PreferencesSchema,
} from '../endpoints/preferences/preferences.js';
import { findLessonsToReplyTo, saveReply, updateLessonBody } from '../queries/comments.js';
import { findDelivery, setExtraLessonRequested } from '../queries/delivery.js';
import {
  findEarlierLessons,
  findLesson,
  findLessonHistory,
  findPlacementQuizzes,
  findUnmarked,
  insertLesson,
  LessonWithResponse,
  updateLessonFeedback,
} from '../queries/lessons.js';
import {
  clearPlacementRequest,
  findOpenPlacements,
  requestPlacement,
} from '../queries/placement.js';
import { addWritingNotes, findPreferences } from '../queries/preferences.js';
import {
  clearQuizRequest,
  findFinishedUnits,
  findStoredMap,
  finishUnit,
  insertEvidence,
  insertUnit,
  saveMapChange,
  setLessonRequested,
} from '../queries/topics.js';
import type { StoredMap } from '../queries/topics.js';
import type { Lesson } from '../schemas.js';
import { deliverLesson } from '../utils/deliver-lesson.js';
import { latestLessonTime, lessonsDue } from '../utils/schedule.js';
import { EarlierLesson, isLearned, planLesson } from '../utils/lesson-plan.js';
import { toLesson, withoutPictures } from '../utils/lesson.js';
import { countLessonsPerWeek, listSubjects, nextSubject } from '../utils/subjects.js';
import { cleanMapChange, daysBetween, inSubject, toTopicMap } from '../utils/topic-map.js';

const HISTORY_LENGTH = 20;
const MAX_UNANSWERED = 3;
// How long a subject's new topics wait for its placement quiz to be answered
const PLACEMENT_WAIT_DAYS = 3;
const LONG_UNIT_LESSONS_PER_WEEK = 5;
const WRITTEN_BY = `${LESSON_MODEL} prompt-v${PROMPT_VERSION}`;

type Db = DatabaseClient['db'];

const forTutor = (row: LessonWithResponse) => ({
  ...withoutPictures(toLesson(row)),
  draft: undefined,
  check: undefined,
});

export type LessonJobOutcome = 'delivered' | 'turned-off' | 'nothing-due' | 'waiting-for-answers';

/**
 * Runs daily, and whenever the learner submits answers, comments or asks for a lesson or quiz. Each step saves
 * its result, so a retry carries on from the step that failed.
 */
export async function processLessonJob(
  { db }: DatabaseClient,
  emailClient: EmailClient,
  generator: StructuredGenerator
): Promise<LessonJobOutcome> {
  const delivery = await findDelivery(db);
  if (!delivery) return finish('turned-off');
  const { userId, sendTo } = delivery;

  await replyToComments(db, generator, userId);

  const stored = await findPreferences(db, userId);
  const preferences = stored ? PreferencesSchema.parse(stored) : DEFAULT_PREFERENCES;
  const saved = stored?.subjects ?? [];

  await markQuizzes(db, generator, userId);
  await writeRequestedQuizzes(db, generator, userId);
  await writePlacementQuizzes(db, generator, userId, preferences, saved);
  if (!sendTo) return finish('turned-off');

  const now = new Date();
  let outcome: LessonJobOutcome | undefined;
  for (;;) {
    const choice = await chooseLesson(db, userId, saved, now);
    if (typeof choice === 'string') return finish(outcome ?? choice);
    await writeLesson(db, emailClient, generator, userId, preferences, choice, now);
    outcome = 'delivered';
  }
}

interface LessonChoice {
  subject: Subject;
  isExtra: boolean;
  earlier: EarlierLesson[];
}

/** Picks the subject of the lesson to write now, or says why there is none. */
async function chooseLesson(
  db: Db,
  userId: string,
  saved: Subject[],
  now: Date
): Promise<LessonChoice | LessonJobOutcome> {
  const [delivery, map, placements, earlier] = await Promise.all([
    findDelivery(db),
    findStoredMap(db, userId),
    findOpenPlacements(db, userId),
    findEarlierLessons(db, userId),
  ]);
  const isExtra = !!delivery?.lessonRequested;

  const subjects = listSubjects(
    saved,
    map.topics.map(({ subject }) => subject)
  );
  const active = subjects.filter(({ lessonsPerWeek }) => lessonsPerWeek > 0);
  const placed = active.filter(
    ({ name }) =>
      !placements.some(
        ({ subject, quiz }) =>
          subject === name && (!quiz || daysBetween(quiz.createdUtc, now) < PLACEMENT_WAIT_DAYS)
      )
  );

  const perWeek = countLessonsPerWeek(placed);
  const regular = earlier.filter(({ extra }) => !extra);
  const today = regular.filter(({ createdUtc }) => createdUtc >= latestLessonTime(now));
  if (!isExtra && today.length >= lessonsDue(perWeek, now)) return 'nothing-due';

  // Three days' worth
  const maxUnanswered = Math.max(MAX_UNANSWERED, Math.ceil((perWeek * 3) / 7));
  const recent = earlier.slice(0, maxUnanswered);
  if (recent.length === maxUnanswered && recent.every(({ answeredUtc }) => !answeredUtc)) {
    return 'waiting-for-answers';
  }

  const requested = map.topics.find(({ lessonRequested }) => lessonRequested)?.subject;
  const lastWeek = regular.filter(({ createdUtc }) => daysBetween(createdUtc, now) < 7);
  const nameOf = (lesson: { subject: string | null }) => lesson.subject;
  const subject =
    subjects.find(({ name }) => name === requested) ??
    nextSubject(placed.length ? placed : active, lastWeek.map(nameOf), today.map(nameOf));
  if (!subject) {
    await setExtraLessonRequested(db, userId, false);
    return 'nothing-due';
  }
  return { subject, isExtra, earlier: earlier.filter((lesson) => lesson.subject === subject.name) };
}

async function writeLesson(
  db: Db,
  emailClient: EmailClient,
  generator: StructuredGenerator,
  userId: string,
  preferences: Preferences,
  { subject, isExtra, earlier }: LessonChoice,
  now: Date
): Promise<void> {
  const history = (await findLessonHistory(db, userId, HISTORY_LENGTH, subject.name)).map(forTutor);
  let map = await findStoredMap(db, userId);
  const makePlan = () =>
    planLesson(inSubject(toTopicMap(map), subject.name), subject, earlier, now);

  let plan = makePlan();
  const hasUnit = map.units.some((unit) => unit.subject === subject.name);
  if (plan.purpose === 'new-topic' && !plan.isRequested && !hasUnit) {
    await startUnit(db, generator, userId, preferences, map, history, subject);
    map = await findStoredMap(db, userId);
    plan = makePlan();
  }

  const write = (rejected?: { lesson: NextLesson['lesson']; problems: string[] }) =>
    generator.generate({
      model: LESSON_MODEL,
      system: NEXT_LESSON_PROMPT,
      prompt: buildNextLessonPrompt(plan, preferences, toTopicMap(map), history, now, rejected),
      schema: NextLessonSchema,
    });
  const checkLesson = (written: NextLesson) =>
    generator.generate({
      model: LESSON_MODEL,
      system: CHECK_PROMPT,
      prompt: buildCheckPrompt(plan, written.lesson, preferences, toTopicMap(map), history),
      schema: LessonCheckSchema,
    });

  let written = await write();
  let check = await checkLesson(written);
  let rewrittenFor: string[] | undefined;
  if (check.problems.length) {
    rewrittenFor = check.problems;
    written = await write({ lesson: written.lesson, problems: rewrittenFor });
    // Sent even if problems remain, with a warning, so that a fussy check can't stop the lessons
    check = await checkLesson(written);
  }
  const { lesson, mapChange } = written;

  const change = cleanMapChange(map, withSubject(mapChange, subject.name));
  await saveMapChange(db, userId, change);
  const known = new Set([...map.topics, ...change.topics].map(({ id }) => id));
  const topicId = lesson.topicId && known.has(lesson.topicId) ? lesson.topicId : null;
  if (plan.purpose === 'new-topic' && !topicId) {
    logger.warn(`Lesson written for a topic that is not on the map: ${lesson.topicId}`);
  }

  await deliverLesson(db, emailClient, {
    userId,
    title: lesson.title,
    openingQuestions: lesson.openingQuestions,
    decision: lesson.decision,
    body: await illustrate(generator, lesson),
    questions: lesson.questions.map((question) => ({
      ...question,
      topicIds: question.topicIds.filter((id) => known.has(id)),
    })),
    topicId,
    subject: subject.name,
    extra: isExtra,
    purpose: plan.purpose,
    check: { ...check, rewrittenFor },
    mapChange:
      change.topics.length + change.addLinks.length + change.removeLinks.length ? change : null,
    writtenBy: WRITTEN_BY,
  });
  if (isExtra) await setExtraLessonRequested(db, userId, false);
  if (topicId) await setLessonRequested(db, userId, topicId, false);
  if (plan.finishesUnitId) await finishUnit(db, plan.finishesUnitId);
}

async function replyToComments(
  db: Db,
  generator: StructuredGenerator,
  userId: string
): Promise<void> {
  for (const lessonId of await findLessonsToReplyTo(db, userId)) {
    const found = await findLesson(db, lessonId);
    if (!found) continue;
    const lesson = forTutor(found);
    const stored = await findPreferences(db, userId);
    const { replies } = await generator.generate({
      model: LESSON_MODEL,
      system: REPLY_PROMPT,
      prompt: buildReplyPrompt(
        lesson,
        stored ? PreferencesSchema.parse(stored) : DEFAULT_PREFERENCES
      ),
      schema: ReplySchema,
    });

    await db.transaction(async (tx) => {
      const body = [...found.lesson.body];
      const notes: string[] = [];
      for (const { commentId, reply, corrections, writingNote } of replies) {
        if (!lesson.comments.some(({ id, reply }) => id === commentId && !reply)) continue;
        const changed = corrections.filter(
          ({ blockIndex, text }) => body[blockIndex] && body[blockIndex].text !== text
        );
        await saveReply(
          tx,
          commentId,
          reply,
          changed.map(({ blockIndex }) => ({ blockIndex, was: body[blockIndex].text }))
        );
        for (const { blockIndex, text } of changed)
          body[blockIndex] = {
            type: body[blockIndex].type === 'diagram' ? 'p' : body[blockIndex].type,
            text,
          };
        if (writingNote) notes.push(writingNote);
      }
      await updateLessonBody(tx, lessonId, body);
      await addWritingNotes(tx, userId, notes);
    });
  }
}

async function markQuizzes(db: Db, generator: StructuredGenerator, userId: string): Promise<void> {
  const toMark = (await findUnmarked(db, userId)).map(forTutor);
  if (!toMark.length) return;
  const { topics } = await findStoredMap(db, userId);
  const { marks } = await generator.generate({
    model: LESSON_MODEL,
    system: MARKING_PROMPT,
    prompt: buildMarkingPrompt({ topics }, toMark),
    schema: MarkingSchema,
  });

  await db.transaction(async (tx) => {
    for (const { lessonId, feedback, evidence } of marks) {
      const quiz = toMark.find(({ id }) => id === lessonId);
      if (!quiz?.response) continue;
      const { answers } = quiz.response;
      await updateLessonFeedback(tx, userId, lessonId, feedback);

      await insertEvidence(
        tx,
        evidence.flatMap(({ questionId, topicId, result, note }) => {
          const answer = answers.find((given) => given.questionId === questionId);
          if (!answer || answer.notKnown || !topics.some(({ id }) => id === topicId)) return [];
          const tested = quiz.questions.find(({ id }) => id === questionId)?.topicIds;
          if (tested?.length && !tested.includes(topicId)) return [];
          const { confidence } = answer;
          return [{ userId, lessonId, questionId, topicId, result, confidence, note }];
        })
      );

      // Nothing to follow up on when it is all new to them
      const knowsSome = answers.some(({ notKnown }) => !notKnown);
      if (quiz.subject && quiz.placementRound === 1 && knowsSome) {
        await requestPlacement(tx, userId, [quiz.subject], 2);
      }
    }
  });
}

async function startUnit(
  db: Db,
  generator: StructuredGenerator,
  userId: string,
  preferences: Preferences,
  stored: StoredMap,
  history: Lesson[],
  { name: subject, lessonsPerWeek }: Subject
): Promise<void> {
  const topicMap = toTopicMap(stored);
  const { unit, mapChange } = await generator.generate({
    model: LESSON_MODEL,
    system: UNIT_PROMPT,
    prompt: buildUnitPrompt(
      subject,
      lessonsPerWeek < LONG_UNIT_LESSONS_PER_WEEK,
      preferences,
      topicMap,
      await findFinishedUnits(db, userId),
      history
    ),
    schema: UnitPlanSchema,
  });
  const change = cleanMapChange(stored, withSubject(mapChange, subject));
  const taken = topicMap.units.flatMap(({ topicIds }) => topicIds);
  const toLearn = [
    ...inSubject(topicMap, subject).topics.filter(
      (topic) => !isLearned(topic) && !taken.includes(topic.id)
    ),
    ...change.topics,
  ];
  const topicIds = unit.topicIds.filter((topicId) => toLearn.some(({ id }) => id === topicId));

  await db.transaction(async (tx) => {
    await saveMapChange(tx, userId, change);
    if (topicIds.length) await insertUnit(tx, userId, { ...unit, subject, topicIds });
    else logger.warn(`Unit planned without anything left to learn: ${unit.name}`);
  });
}

async function writeRequestedQuizzes(
  db: Db,
  generator: StructuredGenerator,
  userId: string
): Promise<void> {
  const map = toTopicMap(await findStoredMap(db, userId));
  for (const topic of map.topics.filter(({ quizRequested }) => quizRequested)) {
    const quiz = await generator.generate({
      model: LESSON_MODEL,
      system: TOPIC_QUIZ_PROMPT,
      prompt: buildTopicQuizPrompt(topic, map),
      schema: TopicQuizSchema,
    });
    await db.transaction(async (tx) => {
      await insertLesson(tx, {
        ...quiz,
        questions: quiz.questions.map((question) => ({ ...question, topicIds: [topic.id] })),
        userId,
        kind: 'quiz',
        topicId: topic.id,
        subject: topic.subject,
        body: [],
        writtenBy: WRITTEN_BY,
      });
      await clearQuizRequest(tx, userId, topic.id);
    });
  }
}

async function writePlacementQuizzes(
  db: Db,
  generator: StructuredGenerator,
  userId: string,
  preferences: Preferences,
  saved: Subject[]
): Promise<void> {
  for (const { subject, round, quiz } of await findOpenPlacements(db, userId)) {
    if (quiz) continue;
    const map = await findStoredMap(db, userId);
    const onMap = map.topics.some((topic) => topic.subject === subject);
    // Removed before its quiz was written
    if (!onMap && !saved.some(({ name }) => name === subject)) {
      await clearPlacementRequest(db, userId, subject);
      continue;
    }

    const { mapChange, questions, ...written } = await generator.generate({
      model: LESSON_MODEL,
      system: PLACEMENT_PROMPT,
      prompt: buildPlacementPrompt(
        subject,
        round,
        preferences,
        toTopicMap(map),
        (await findPlacementQuizzes(db, userId, subject)).map(forTutor)
      ),
      schema: PlacementQuizSchema,
    });
    const change = cleanMapChange(map, withSubject(mapChange, subject));
    const known = new Set([...map.topics, ...change.topics].map(({ id }) => id));
    await db.transaction(async (tx) => {
      await saveMapChange(tx, userId, change);
      await insertLesson(tx, {
        ...written,
        questions: questions.map((question) => ({
          ...question,
          topicIds: question.topicIds.filter((id) => known.has(id)),
        })),
        userId,
        kind: 'quiz',
        subject,
        placementRound: round,
        body: [],
        mapChange: change,
        writtenBy: WRITTEN_BY,
      });
      await clearPlacementRequest(tx, userId, subject);
    });
  }
}

const withSubject = <T extends Omit<MapChange['topics'][number], 'subject'>>(
  change: { topics: T[] } & Omit<MapChange, 'topics'>,
  subject: string
) => ({
  ...change,
  topics: change.topics.map((topic) => ({ ...topic, subject })),
});

async function finish(outcome: LessonJobOutcome): Promise<LessonJobOutcome> {
  if (config.LEARNING_HARNESS_HEALTHCHECK_URL) {
    try {
      await fetch(config.LEARNING_HARNESS_HEALTHCHECK_URL);
    } catch (error) {
      logger.error('Failed to ping lesson healthcheck:', error);
    }
  }
  return outcome;
}
