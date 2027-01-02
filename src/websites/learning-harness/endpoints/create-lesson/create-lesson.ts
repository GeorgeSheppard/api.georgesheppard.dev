import { z } from 'zod';
import { config } from '@config/index.js';
import { logger } from '@core/telemetry/logger.js';
import type { ContextWithUserId } from '@core/types/context.js';
import { insertLesson, markLessonEmailed } from '../../queries/lessons.js';
import { LessonBlockSchema, LessonQuestionSchema } from '../../schemas.js';
import { findOwnerId } from '../../utils/owner.js';
import { renderLessonEmail } from '../../views/lesson-email.js';

export const CreateLessonRequestSchema = z.object({
  title: z.string().min(1).max(200),
  body: z.array(LessonBlockSchema).min(1),
  questions: z
    .array(LessonQuestionSchema)
    .min(1)
    .refine((questions) => new Set(questions.map(({ id }) => id)).size === questions.length, {
      message: 'Question ids must be unique',
    }),
  decision: z
    .string()
    .min(1)
    .describe('Why this lesson was chosen, citing the earlier answers it builds on'),
});

export const CreateLessonResponseSchema = z.object({
  lessonId: z.string().uuid(),
  quizUrl: z.string().url(),
  emailed: z.boolean(),
});

export type CreateLessonRequest = z.infer<typeof CreateLessonRequestSchema>;
export type CreateLessonResponse = z.infer<typeof CreateLessonResponseSchema>;

export async function createLesson(
  c: ContextWithUserId,
  request: CreateLessonRequest
): Promise<CreateLessonResponse> {
  const userId = c.get('userId');
  const { db } = c.get('databaseClient');

  const lesson = await insertLesson(db, { userId, ...request });
  const quizUrl = new URL(`/learning-harness/quiz/${lesson.id}`, config.BACKEND_URL).href;
  const stored = { lessonId: lesson.id, quizUrl, emailed: false };

  // Anyone with an account can reach this tool, so only the owner triggers email
  const sendTo = config.LEARNING_HARNESS_SEND_TO ?? config.LEARNING_HARNESS_OWNER_EMAIL;
  if (!sendTo || userId !== (await findOwnerId(db))) {
    logger.info(`Lesson ${lesson.id} stored without email: ${userId} is not the owner`);
    return stored;
  }

  try {
    await c.get('emailClient').sendHtmlEmail({
      from: 'LearningHarness <lessons@mail.georgesheppard.dev>',
      to: [sendTo],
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
