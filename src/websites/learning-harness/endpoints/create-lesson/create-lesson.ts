import { z } from 'zod';
import type { ContextWithUserId } from '@core/types/context.js';
import { LessonBlockSchema, LessonQuestionSchema } from '../../schemas.js';
import { deliverLesson } from '../../utils/deliver-lesson.js';

export const UNIQUE_IDS = [
  (questions: { id: string }[]) => new Set(questions.map(({ id }) => id)).size === questions.length,
  { message: 'Question ids must be unique' },
] as const;

export const CreateLessonRequestSchema = z.object({
  title: z.string().min(1).max(200),
  openingQuestions: z.array(z.string().min(1)).max(2).optional(),
  body: z.array(LessonBlockSchema).min(1),
  questions: z
    .array(LessonQuestionSchema)
    .min(1)
    .refine(...UNIQUE_IDS),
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
  return deliverLesson(c.get('databaseClient').db, c.get('emailClient'), {
    userId: c.get('userId'),
    ...request,
  });
}
