import { z } from 'zod';
import type { ContextWithUserId } from '@core/types/context.js';
import { findLessonHistory } from '../../queries/lessons.js';
import { LessonSchema } from '../../schemas.js';
import { toLesson, withoutPictures } from '../../utils/lesson.js';

export const GetLessonHistoryRequestSchema = z.object({
  limit: z.number().int().min(1).max(100).default(10),
});

export const GetLessonHistoryResponseSchema = z.object({ lessons: z.array(LessonSchema) });

export type GetLessonHistoryRequest = z.infer<typeof GetLessonHistoryRequestSchema>;
export type GetLessonHistoryResponse = z.infer<typeof GetLessonHistoryResponseSchema>;

export async function getLessonHistory(
  c: ContextWithUserId,
  { limit }: GetLessonHistoryRequest
): Promise<GetLessonHistoryResponse> {
  const { db } = c.get('databaseClient');
  const history = await findLessonHistory(db, c.get('userId'), limit);
  return { lessons: history.map(toLesson).map(withoutPictures) };
}
