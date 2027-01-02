import { z } from 'zod';
import type { ContextWithUserId } from '@core/types/context.js';
import { updateLessonFeedback } from '../../queries/lessons.js';
import { LessonFeedbackSchema } from '../../schemas.js';

export const SaveLessonFeedbackRequestSchema = z.object({
  lessonId: z.string().uuid(),
  feedback: LessonFeedbackSchema,
});

export const SaveLessonFeedbackResponseSchema = z.object({
  success: z.boolean().describe('False when the lesson has no submitted quiz'),
});

export type SaveLessonFeedbackRequest = z.infer<typeof SaveLessonFeedbackRequestSchema>;
export type SaveLessonFeedbackResponse = z.infer<typeof SaveLessonFeedbackResponseSchema>;

export async function saveLessonFeedback(
  c: ContextWithUserId,
  { lessonId, feedback }: SaveLessonFeedbackRequest
): Promise<SaveLessonFeedbackResponse> {
  const { db } = c.get('databaseClient');
  return { success: await updateLessonFeedback(db, c.get('userId'), lessonId, feedback) };
}
