import { config } from '@config/index.js';
import type { DatabaseClient } from '@core/database/client.js';
import { logger } from '@core/telemetry/logger.js';
import type { MapChange, Subject } from '@core/types/lesson.js';
import type { StructuredGenerator } from '@core/utils/claude-code-client.js';
import type { EmailClient } from '@core/utils/mailgun.js';
import {
  buildDraftMapPrompt,
  buildMarkingPrompt,
  buildNextLessonPrompt,
  buildPlacementPrompt,
  buildTopicQuizPrompt,
  buildUnitPrompt,
  DRAFT_MAP_PROMPT,
  DraftMapSchema,
  LESSON_MODEL,
  MARKING_PROMPT,
  MarkingSchema,
  NEXT_LESSON_PROMPT,
  NextLessonSchema,
  PLACEMENT_PROMPT,
  PlacementQuizSchema,
  PROMPT_VERSION,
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
import { findDelivery, setExtraLessonRequested } from '../queries/delivery.js';
import {
  findLessonHistory,
  findPlacementQuizzes,
  findUnmarked,
  insertLesson,
  LessonWithResponse,
  updateLessonFeedback,
} from '../queries/lessons.js';
import { clearPlacementRequest, findOpenPlacements } from '../queries/placement.js';
import { findPreferences } from '../queries/preferences.js';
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
import type { TopicMap } from '../schemas.js';
import { deliverLesson } from '../utils/deliver-lesson.js';
import { latestLessonTime } from '../utils/schedule.js';
import { isLearned, planLesson } from '../utils/lesson-plan.js';
import { toLesson } from '../utils/lesson.js';
import { listSubjects } from '../utils/subjects.js';
import { cleanMapChange, daysBetween, toTopicMap } from '../utils/topic-map.js';

const HISTORY_LENGTH = 20;
const MAX_UNANSWERED = 3;
// How long a subject's new topics wait for its placement quiz to be answered
const PLACEMENT_WAIT_DAYS = 3;
const WRITTEN_BY = `${LESSON_MODEL} prompt-v${PROMPT_VERSION}`;

type Db = DatabaseClient['db'];

const forTutor = (row: LessonWithResponse) => ({ ...toLesson(row), draft: undefined });

export type LessonJobOutcome = 'delivered' | 'turned-off' | 'already-sent' | 'waiting-for-answers';

/**
 * Runs daily, and whenever the learner submits answers or asks for a lesson or quiz. Each step saves
 * its result, so a retry carries on from the step that failed.
 */
export async function processLessonJob(
  { db }: DatabaseClient,
  emailClient: EmailClient,
  generator: StructuredGenerator
): Promise<LessonJobOutcome> {
  const delivery = await findDelivery(db);
  if (!delivery) return finish('turned-off');
  const { userId, sendTo, lessonRequested } = delivery;

  const storedPreferences = await findPreferences(db, userId);
  const preferences = storedPreferences
    ? PreferencesSchema.parse(storedPreferences)
    : DEFAULT_PREFERENCES;
  const findHistory = () => findLessonHistory(db, userId, HISTORY_LENGTH);

  let map = await findStoredMap(db, userId);
  if (!map.topics.length && !sendTo) return finish('turned-off');

  await updateMap(db, generator, userId, preferences, map, await findHistory());
  map = await findStoredMap(db, userId);
  await writeRequestedQuizzes(db, generator, userId, toTopicMap(map));
  await writePlacementQuizzes(db, generator, userId, preferences);
  map = await findStoredMap(db, userId);
  if (!sendTo) return finish('turned-off');

  const history = await findHistory();
  const sent = history.filter(({ lesson }) => lesson.kind === 'lesson');
  const now = new Date();
  const isSent = sent.length > 0 && sent[0].lesson.createdUtc >= latestLessonTime(now);
  if (isSent && !lessonRequested) {
    return finish('already-sent');
  }

  const recent = sent.slice(0, MAX_UNANSWERED);
  if (recent.length === MAX_UNANSWERED && recent.every(({ response }) => !response)) {
    return finish('waiting-for-answers');
  }

  const subjects = listSubjects(
    preferences.subjects,
    map.topics.map(({ area }) => area)
  );
  const placements = await findOpenPlacements(db, userId);
  const waiting = placements.flatMap(({ subject, quiz }) =>
    !quiz || daysBetween(quiz.createdUtc, now) < PLACEMENT_WAIT_DAYS ? subject : []
  );
  const makePlan = () =>
    planLesson(
      toTopicMap(map),
      holdSubjects(subjects, waiting),
      sent.map(({ lesson }) => lesson),
      now
    );
  let plan = makePlan();
  const { subject } = plan;
  if (subject && !toTopicMap(map).units.some(({ area }) => area === subject)) {
    const active = subjects.filter(({ frequency }) => frequency !== 'paused').length;
    await startUnit(db, generator, userId, preferences, map, history, subject, active > 1);
    map = await findStoredMap(db, userId);
    plan = makePlan();
  }
  const topicMap = toTopicMap(map);

  const { lesson, mapChange } = await generator.generate({
    model: LESSON_MODEL,
    system: NEXT_LESSON_PROMPT,
    prompt: buildNextLessonPrompt(plan, preferences, topicMap, history.map(forTutor), now),
    schema: NextLessonSchema,
  });

  const change = cleanMapChange(map, mapChange);
  await saveMapChange(db, userId, change);
  const known = new Set([...map.topics, ...change.topics].map(({ id }) => id));
  const topicId = lesson.topicId && known.has(lesson.topicId) ? lesson.topicId : null;
  if (plan.purpose === 'new-topic' && !topicId) {
    logger.warn(`Lesson written for a topic that is not on the map: ${lesson.topicId}`);
  }

  await deliverLesson(db, emailClient, {
    userId,
    ...lesson,
    questions: lesson.questions.map((question) => ({
      ...question,
      topicIds: question.topicIds.filter((id) => known.has(id)),
    })),
    topicId,
    purpose: plan.purpose,
    mapChange:
      change.topics.length + change.addLinks.length + change.removeLinks.length ? change : null,
    writtenBy: WRITTEN_BY,
  });
  await setExtraLessonRequested(db, userId, false);
  if (topicId) await setLessonRequested(db, userId, topicId, false);
  if (plan.finishesUnitId) await finishUnit(db, plan.finishesUnitId);
  return finish('delivered');
}

/** Marks submitted quizzes. The first time, drafts the map and reads the earlier answers onto it. */
async function updateMap(
  db: Db,
  generator: StructuredGenerator,
  userId: string,
  preferences: Preferences,
  stored: { topics: MapChange['topics'] },
  history: LessonWithResponse[]
): Promise<void> {
  let draft: MapChange | undefined;
  if (!stored.topics.length) {
    const { topics, links } = await generator.generate({
      model: LESSON_MODEL,
      system: DRAFT_MAP_PROMPT,
      prompt: buildDraftMapPrompt(preferences, history.map(forTutor)),
      schema: DraftMapSchema,
    });
    draft = cleanMapChange(
      { topics: [], links: [] },
      { topics, addLinks: links, removeLinks: [], reason: '' }
    );
  }
  const topics = draft?.topics ?? stored.topics;

  const answered = draft
    ? history.filter(({ response }) => response)
    : await findUnmarked(db, userId);
  const toMark = answered.map(forTutor);
  const { marks } = toMark.length
    ? await generator.generate({
        model: LESSON_MODEL,
        system: MARKING_PROMPT,
        prompt: buildMarkingPrompt({ topics }, toMark),
        schema: MarkingSchema,
      })
    : { marks: [] };

  await db.transaction(async (tx) => {
    if (draft) await saveMapChange(tx, userId, draft);

    for (const { lessonId, feedback, evidence } of marks) {
      const quiz = toMark.find(({ id }) => id === lessonId);
      const response = quiz?.response;
      if (!response) continue;
      if (!response.feedback) await updateLessonFeedback(tx, userId, lessonId, feedback);

      await insertEvidence(
        tx,
        evidence.flatMap(({ questionId, topicId, result, note }) => {
          const answer = response.answers.find((given) => given.questionId === questionId);
          if (!answer || answer.notKnown || !topics.some(({ id }) => id === topicId)) return [];
          const tested = quiz.questions.find(({ id }) => id === questionId)?.topicIds;
          if (tested?.length && !tested.includes(topicId)) return [];
          const { confidence } = answer;
          return [{ userId, lessonId, questionId, topicId, result, confidence, note }];
        })
      );
    }
  });
}

async function startUnit(
  db: Db,
  generator: StructuredGenerator,
  userId: string,
  preferences: Preferences,
  stored: StoredMap,
  history: LessonWithResponse[],
  subject: string,
  isShort: boolean
): Promise<void> {
  const topicMap = toTopicMap(stored);
  const { unit, mapChange } = await generator.generate({
    model: LESSON_MODEL,
    system: UNIT_PROMPT,
    prompt: buildUnitPrompt(
      subject,
      isShort,
      preferences,
      topicMap,
      await findFinishedUnits(db, userId),
      history.map(forTutor)
    ),
    schema: UnitPlanSchema,
  });
  const change = cleanMapChange(stored, {
    ...mapChange,
    topics: mapChange.topics.map((topic) => ({ ...topic, area: subject })),
  });
  const taken = topicMap.units.flatMap(({ topicIds }) => topicIds);
  const toLearn = [
    ...topicMap.topics.filter((topic) => !isLearned(topic) && !taken.includes(topic.id)),
    ...change.topics,
  ];
  const topicIds = unit.topicIds.filter((topicId) => toLearn.some(({ id }) => id === topicId));

  await db.transaction(async (tx) => {
    await saveMapChange(tx, userId, change);
    if (topicIds.length) await insertUnit(tx, userId, { ...unit, area: subject, topicIds });
    else logger.warn(`Unit planned without anything left to learn: ${unit.name}`);
  });
}

async function writeRequestedQuizzes(
  db: Db,
  generator: StructuredGenerator,
  userId: string,
  map: TopicMap
): Promise<void> {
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
  preferences: Preferences
): Promise<void> {
  for (const { subject, quiz } of await findOpenPlacements(db, userId)) {
    if (quiz) continue;
    const map = await findStoredMap(db, userId);
    const areas = map.topics.map(({ area }) => area);
    // Removed from the preferences before its quiz was written
    if (!listSubjects(preferences.subjects, areas).some(({ name }) => name === subject)) {
      await clearPlacementRequest(db, userId, subject);
      continue;
    }

    const { mapChange, questions, ...written } = await generator.generate({
      model: LESSON_MODEL,
      system: PLACEMENT_PROMPT,
      prompt: buildPlacementPrompt(
        subject,
        preferences,
        toTopicMap(map),
        (await findPlacementQuizzes(db, userId, subject)).map(toLesson)
      ),
      schema: PlacementQuizSchema,
    });
    const change = cleanMapChange(map, {
      ...mapChange,
      topics: mapChange.topics.map((topic) => ({ ...topic, area: subject })),
    });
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
        body: [],
        mapChange: change,
        writtenBy: WRITTEN_BY,
      });
      await clearPlacementRequest(tx, userId, subject);
    });
  }
}

/** Pauses the subjects whose level is not known yet, unless there is nothing else to teach. */
function holdSubjects(subjects: Subject[], waiting: string[]): Subject[] {
  const canTeach = subjects.some(
    ({ name, frequency }) => frequency !== 'paused' && !waiting.includes(name)
  );
  if (!canTeach) return subjects;
  return subjects.map((subject) =>
    waiting.includes(subject.name) ? { ...subject, frequency: 'paused' } : subject
  );
}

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
