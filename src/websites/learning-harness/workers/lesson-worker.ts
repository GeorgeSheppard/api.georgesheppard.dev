import { config } from '@config/index.js';
import type { DatabaseClient } from '@core/database/client.js';
import { logger } from '@core/telemetry/logger.js';
import type { StructuredGenerator } from '@core/utils/claude-code-client.js';
import type { EmailClient } from '@core/utils/mailgun.js';
import { chooseLesson } from '../agent/choose-lesson.js';
import { markQuizzes } from '../agent/mark-quizzes.js';
import { prepareLesson } from '../agent/prepare-lesson.js';
import { replyToComments } from '../agent/reply-to-comments.js';
import { writePlacementQuizzes } from '../agent/write-placement-quizzes.js';
import { writeTopicQuizzes } from '../agent/write-topic-quizzes.js';
import { toPreferences } from '../endpoints/preferences/preferences.js';
import { findDelivery } from '../queries/delivery.js';
import { findPreferences } from '../queries/preferences.js';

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
  const run = { db, generator, userId };

  // First, because a comment can change the preferences
  await replyToComments(run);

  const stored = await findPreferences(db, userId);
  const preferences = toPreferences(stored);
  const subjects = stored?.subjects ?? [];

  await markQuizzes(run);
  await writeTopicQuizzes(run);
  await writePlacementQuizzes(run, preferences, subjects);
  if (!sendTo) return finish('turned-off');

  const now = new Date();
  let outcome: LessonJobOutcome | undefined;
  for (;;) {
    const choice = await chooseLesson(run, subjects, now);
    if (typeof choice === 'string') return finish(outcome ?? choice);
    await prepareLesson(run, emailClient, preferences, choice, now);
    outcome = 'delivered';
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
