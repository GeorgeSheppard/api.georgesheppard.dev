import { logger } from '@core/telemetry/logger.js';
import type { DatabaseClient } from '@core/database/client.js';
import type { EmailClient } from '@core/utils/mailgun.js';
import { findDelivery } from '../queries/delivery.js';
import { insertLesson, markLessonEmailed, NewLesson } from '../queries/lessons.js';
import { renderLessonEmail } from '../views/lesson-email.js';
import { quizQrCodeUrl, quizUrl } from './quiz-links.js';

export interface DeliveredLesson {
  lessonId: string;
  quizUrl: string;
  emailed: boolean;
}

export async function deliverLesson(
  db: DatabaseClient['db'],
  emailClient: EmailClient,
  newLesson: NewLesson
): Promise<DeliveredLesson> {
  const lesson = await insertLesson(db, newLesson);
  const stored = { lessonId: lesson.id, quizUrl: quizUrl(lesson.id), emailed: false };

  // Anyone with an account can store a lesson, so only the learner triggers email
  const delivery = await findDelivery(db);
  if (!delivery?.sendTo || delivery.userId !== newLesson.userId) {
    logger.info(`Lesson ${lesson.id} stored without email: delivery is off for ${lesson.userId}`);
    return stored;
  }

  try {
    await emailClient.sendHtmlEmail({
      from: 'LearningHarness <lessons@mail.georgesheppard.dev>',
      to: [delivery.sendTo],
      subject: lesson.title,
      html: await renderLessonEmail(lesson, quizUrl(lesson.id), quizQrCodeUrl(lesson.id)),
    });
  } catch (error) {
    logger.error(`Failed to email lesson ${lesson.id}:`, error);
    return stored;
  }

  await markLessonEmailed(db, lesson.id);
  return { ...stored, emailed: true };
}
