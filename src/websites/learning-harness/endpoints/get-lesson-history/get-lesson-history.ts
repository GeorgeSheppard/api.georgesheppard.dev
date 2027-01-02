import { z } from 'zod';
import type { ContextWithUserId } from '@core/types/context.js';
import { findLessonHistory } from '../../queries/lessons.js';
import {
  LessonBlockSchema,
  LessonFeedbackSchema,
  LessonQuestionSchema,
  LessonResponseSchema,
} from '../../schemas.js';

export const GetLessonHistoryRequestSchema = z.object({
  limit: z.number().int().min(1).max(100).default(10),
});

export const GetLessonHistoryResponseSchema = z.object({
  lessons: z.array(
    z.object({
      id: z.string().uuid(),
      title: z.string(),
      body: z.array(LessonBlockSchema),
      questions: z.array(LessonQuestionSchema),
      decision: z.string(),
      createdUtc: z.string(),
      emailed: z.boolean(),
      response: LessonResponseSchema.extend({
        submittedUtc: z.string(),
        feedback: LessonFeedbackSchema.optional(),
      }).optional(),
    })
  ),
});

export type GetLessonHistoryRequest = z.infer<typeof GetLessonHistoryRequestSchema>;
export type GetLessonHistoryResponse = z.infer<typeof GetLessonHistoryResponseSchema>;

export async function getLessonHistory(
  c: ContextWithUserId,
  { limit }: GetLessonHistoryRequest
): Promise<GetLessonHistoryResponse> {
  const { db } = c.get('databaseClient');
  const history = await findLessonHistory(db, c.get('userId'), limit);

  return GetLessonHistoryResponseSchema.parse({
    lessons: history.map(({ lesson, response }) => ({
      ...lesson,
      createdUtc: lesson.createdUtc.toISOString(),
      emailed: lesson.emailedUtc !== null,
      response: response
        ? {
            answers: response.answers,
            level: response.level ?? undefined,
            nextRequest: response.nextRequest ?? undefined,
            submittedUtc: response.submittedUtc.toISOString(),
            feedback: response.feedback ?? undefined,
          }
        : undefined,
    })),
  });
}
