import { config } from '@config/index.js';
import type { DatabaseClient } from '@core/database/client.js';
import { logger } from '@core/telemetry/logger.js';
import type { MapChange } from '@core/types/lesson.js';
import type { StructuredGenerator } from '@core/utils/claude-code-client.js';
import type { EmailClient } from '@core/utils/mailgun.js';
import {
  buildDraftMapPrompt,
  buildMarkingPrompt,
  buildNextLessonPrompt,
  buildTopicQuizPrompt,
  DRAFT_MAP_PROMPT,
  DraftMapSchema,
  LESSON_MODEL,
  MARKING_PROMPT,
  MarkingSchema,
  NEXT_LESSON_PROMPT,
  NextLessonSchema,
  PROMPT_VERSION,
  TOPIC_QUIZ_PROMPT,
  TopicQuizSchema,
} from '../agent/prompt.js';
import {
  DEFAULT_PREFERENCES,
  Preferences,
  PreferencesSchema,
} from '../endpoints/preferences/preferences.js';
import { findDelivery } from '../queries/delivery.js';
import {
  findLessonHistory,
  insertLesson,
  LessonWithResponse,
  updateLessonFeedback,
} from '../queries/lessons.js';
import { findPreferences } from '../queries/preferences.js';
import {
  clearQuizRequest,
  findStoredMap,
  insertEvidence,
  saveMapChange,
  setLessonRequested,
} from '../queries/topics.js';
import type { TopicMap } from '../schemas.js';
import { deliverLesson } from '../utils/deliver-lesson.js';
import { latestLessonTime } from '../utils/schedule.js';
import { toLesson } from '../utils/lesson.js';
import { cleanMapChange, toTopicMap } from '../utils/topic-map.js';

const HISTORY_LENGTH = 20;
const MAX_UNANSWERED = 3;
const WRITTEN_BY = `${LESSON_MODEL} prompt-v${PROMPT_VERSION}`;

type Db = DatabaseClient['db'];

export type LessonJobOutcome = 'delivered' | 'turned-off' | 'already-sent' | 'waiting-for-answers';

/**
 * Runs daily, and whenever the learner submits answers or asks for a quiz. Each step saves its
 * result, so a retry carries on from the step that failed.
 */
export async function processLessonJob(
  { db }: DatabaseClient,
  emailClient: EmailClient,
  generator: StructuredGenerator
): Promise<LessonJobOutcome> {
  const delivery = await findDelivery(db);
  if (!delivery) return finish('turned-off');
  const { userId, sendTo } = delivery;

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
  if (!sendTo) return finish('turned-off');

  const history = await findHistory();
  const sent = history.filter(({ lesson }) => lesson.kind === 'lesson');
  const now = new Date();
  if (sent.length && sent[0].lesson.createdUtc >= latestLessonTime(now)) {
    return finish('already-sent');
  }

  const recent = sent.slice(0, MAX_UNANSWERED);
  if (recent.length === MAX_UNANSWERED && recent.every(({ response }) => !response)) {
    return finish('waiting-for-answers');
  }

  const { lesson, mapChange } = await generator.generate({
    model: LESSON_MODEL,
    system: NEXT_LESSON_PROMPT,
    prompt: buildNextLessonPrompt(preferences, toTopicMap(map), history.map(toLesson), now),
    schema: NextLessonSchema,
  });

  const change = cleanMapChange(map, mapChange);
  await saveMapChange(db, userId, change);
  const isOnMap = [...map.topics, ...change.topics].some(({ id }) => id === lesson.topicId);
  if (!isOnMap) logger.warn(`Lesson written for a topic that is not on the map: ${lesson.topicId}`);

  await deliverLesson(db, emailClient, {
    userId,
    ...lesson,
    topicId: isOnMap ? lesson.topicId : null,
    mapChange:
      change.topics.length + change.addLinks.length + change.removeLinks.length ? change : null,
    writtenBy: WRITTEN_BY,
  });
  if (isOnMap) await setLessonRequested(db, userId, lesson.topicId, false);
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
      prompt: buildDraftMapPrompt(preferences, history.map(toLesson)),
      schema: DraftMapSchema,
    });
    draft = cleanMapChange(
      { topics: [], links: [] },
      { topics, addLinks: links, removeLinks: [], reason: '' }
    );
  }
  const topics = draft?.topics ?? stored.topics;

  const toMark = history
    .map(toLesson)
    .filter(({ response }) => response && (draft || !response.feedback));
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
      const response = toMark.find(({ id }) => id === lessonId)?.response;
      if (!response) continue;
      if (!response.feedback) await updateLessonFeedback(tx, userId, lessonId, feedback);

      await insertEvidence(
        tx,
        evidence.flatMap(({ questionId, topicId, result, note }) => {
          const answer = response.answers.find((given) => given.questionId === questionId);
          if (!answer || !topics.some(({ id }) => id === topicId)) return [];
          const { confidence } = answer;
          return [{ userId, lessonId, questionId, topicId, result, confidence, note }];
        })
      );
    }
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
