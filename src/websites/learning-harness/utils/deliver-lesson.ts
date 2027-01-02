import { config } from '@config/index.js';
import { logger } from '@core/telemetry/logger.js';
import type { DatabaseClient } from '@core/database/client.js';
import type { EmailClient } from '@core/utils/mailgun.js';
import { findDelivery } from '../queries/delivery.js';
import { insertLesson, markLessonEmailed, NewLesson } from '../queries/lessons.js';
import { diagramFilename, renderLessonEmail } from '../views/lesson-email.js';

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
  const quizUrl = new URL(`/lessons/${lesson.id}`, config.LEARNING_HARNESS_WEBSITE_URL).href;
  const stored = { lessonId: lesson.id, quizUrl, emailed: false };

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
      html: await renderLessonEmail(lesson, quizUrl),
      images: lesson.body.flatMap(({ png }, index) =>
        png ? [{ filename: diagramFilename(index), png: Buffer.from(png, 'base64') }] : []
      ),
    });
  } catch (error) {
    logger.error(`Failed to email lesson ${lesson.id}:`, error);
    return stored;
  }

  await markLessonEmailed(db, lesson.id);
  return { ...stored, emailed: true };
}
