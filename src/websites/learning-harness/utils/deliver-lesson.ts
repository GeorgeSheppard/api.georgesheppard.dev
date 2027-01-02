import { config } from '@config/index.js';
import { logger } from '@core/telemetry/logger.js';
import type { DatabaseClient } from '@core/database/client.js';
import type { EmailClient } from '@core/utils/mailgun.js';
import { insertLesson, markLessonEmailed, NewLesson } from '../queries/lessons.js';
import { renderLessonEmail } from '../views/lesson-email.js';

export interface DeliveredLesson {
  lessonId: string;
  quizUrl: string;
  emailed: boolean;
}

export function buildQuizUrl(lessonId: string, websiteUrl = config.LEARNING_HARNESS_WEBSITE_URL) {
  return websiteUrl
    ? new URL(`/lessons/${lessonId}`, websiteUrl).href
    : new URL(`/learning-harness/quiz/${lessonId}`, config.BACKEND_URL).href;
}

export async function deliverLesson(
  db: DatabaseClient['db'],
  emailClient: EmailClient,
  newLesson: NewLesson
): Promise<DeliveredLesson> {
  const lesson = await insertLesson(db, newLesson);
  const quizUrl = buildQuizUrl(lesson.id);
  const stored = { lessonId: lesson.id, quizUrl, emailed: false };

  // Anyone with an account can store a lesson, so only the configured learner triggers email
  if (!config.LEARNING_HARNESS_EMAIL || newLesson.userId !== config.LEARNING_HARNESS_USER_ID) {
    logger.info(`Lesson ${lesson.id} stored without email: ${newLesson.userId} is not the learner`);
    return stored;
  }

  try {
    await emailClient.sendHtmlEmail({
      from: 'LearningHarness <lessons@mail.georgesheppard.dev>',
      to: [config.LEARNING_HARNESS_EMAIL],
      subject: lesson.title,
      html: await renderLessonEmail(lesson, quizUrl),
    });
  } catch (error) {
    logger.error(`Failed to email lesson ${lesson.id}:`, error);
    return stored;
  }

  await markLessonEmailed(db, lesson.id);
  return { ...stored, emailed: true };
}
