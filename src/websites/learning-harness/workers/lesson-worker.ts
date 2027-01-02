import { config } from '@config/index.js';
import type { DatabaseClient } from '@core/database/client.js';
import { logger } from '@core/telemetry/logger.js';
import type { StructuredGenerator } from '@core/utils/claude-code-client.js';
import type { EmailClient } from '@core/utils/mailgun.js';
import {
  buildPrompt,
  LESSON_MODEL,
  PROMPT_VERSION,
  SYSTEM_PROMPT,
  TutorOutputSchema,
} from '../agent/prompt.js';
import { DEFAULT_PREFERENCES, PreferencesSchema } from '../endpoints/preferences/preferences.js';
import { findDelivery } from '../queries/delivery.js';
import { findLessonHistory, updateLessonFeedback } from '../queries/lessons.js';
import { findPreferences } from '../queries/preferences.js';
import { deliverLesson } from '../utils/deliver-lesson.js';
import { latestLessonTime } from '../utils/schedule.js';
import { toLesson } from '../utils/lesson.js';

const HISTORY_LENGTH = 20;
const MAX_UNANSWERED = 3;

export type LessonJobOutcome = 'delivered' | 'turned-off' | 'already-sent' | 'waiting-for-answers';

export async function processLessonJob(
  { db }: DatabaseClient,
  emailClient: EmailClient,
  generator: StructuredGenerator
): Promise<LessonJobOutcome> {
  const delivery = await findDelivery(db);
  if (!delivery?.sendTo) return finish('turned-off');
  const { userId } = delivery;

  const history = await findLessonHistory(db, userId, HISTORY_LENGTH);
  const now = new Date();
  if (history.length && history[0].lesson.createdUtc >= latestLessonTime(now)) {
    return finish('already-sent');
  }

  const recent = history.slice(0, MAX_UNANSWERED);
  if (recent.length === MAX_UNANSWERED && recent.every(({ response }) => !response)) {
    return finish('waiting-for-answers');
  }

  const storedPreferences = await findPreferences(db, userId);
  const { feedback, lesson } = await generator.generate({
    model: LESSON_MODEL,
    system: SYSTEM_PROMPT,
    prompt: buildPrompt(
      storedPreferences ? PreferencesSchema.parse(storedPreferences) : DEFAULT_PREFERENCES,
      history.map(toLesson),
      now
    ),
    schema: TutorOutputSchema,
  });

  const unmarked = new Set(
    history.filter(({ response }) => response && !response.feedback).map(({ lesson }) => lesson.id)
  );
  for (const { lessonId, feedback: marks } of feedback) {
    if (unmarked.has(lessonId)) await updateLessonFeedback(db, userId, lessonId, marks);
  }

  await deliverLesson(db, emailClient, {
    userId,
    ...lesson,
    writtenBy: `${LESSON_MODEL} prompt-v${PROMPT_VERSION}`,
  });
  return finish('delivered');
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
