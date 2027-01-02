import { config } from '@config/index.js';
import { logger } from '@core/telemetry/logger.js';
import type { DatabaseClient } from '@core/database/client.js';
import type { EmailClient } from '@core/utils/mailgun.js';
import { findDelivery } from '../queries/delivery.js';
import { insertLesson, markLessonEmailed, NewLesson } from '../queries/lessons.js';
import { diagramFilename, renderLessonEmail } from '../views/lesson-email.js';

export async function deliverLesson(
  db: DatabaseClient['db'],
  emailClient: EmailClient,
  newLesson: NewLesson
): Promise<void> {
  const lesson = await insertLesson(db, newLesson);
  const quizUrl = new URL(`/lessons/${lesson.id}`, config.LEARNING_HARNESS_WEBSITE_URL).href;

  // Lessons may have been turned off while this one was written
  const delivery = await findDelivery(db);
  if (!delivery?.sendTo || delivery.userId !== newLesson.userId) {
    logger.info(`Lesson ${lesson.id} stored without email: delivery is off for ${lesson.userId}`);
    return;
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
    return;
  }

  await markLessonEmailed(db, lesson.id);
}
