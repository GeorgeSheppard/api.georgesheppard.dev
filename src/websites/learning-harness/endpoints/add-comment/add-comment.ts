import { z } from 'zod';
import { enqueueLessonJob } from '@core/queue/client.js';
import type { ContextWithUserId } from '@core/types/context.js';
import { insertComment } from '../../queries/comments.js';
import { COMMENT_KINDS, Lesson } from '../../schemas.js';
import { getLesson } from '../get-lesson/get-lesson.js';

export const AddCommentSchema = z
  .object({
    kind: z.enum(COMMENT_KINDS),
    blockIndex: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe('The part of the body it is about. Leave out for the whole lesson'),
    text: z.string().trim().max(5000).describe('Can be empty when a part is unclear'),
  })
  .refine(
    ({ kind, blockIndex, text }) => text || (kind === 'unclear' && blockIndex !== undefined),
    { message: 'Say what it is about', path: ['text'] }
  );

export type AddComment = z.infer<typeof AddCommentSchema>;

export type AddCommentResult =
  | { status: 201; body: Lesson }
  | { status: 400 | 404; body: { error: string } };

export async function addComment(
  c: ContextWithUserId,
  lessonId: string,
  comment: AddComment
): Promise<AddCommentResult> {
  const lesson = await getLesson(c, lessonId);
  if (!lesson) return { status: 404, body: { error: 'Lesson not found' } };
  if (comment.blockIndex !== undefined && comment.blockIndex >= lesson.body.length) {
    return { status: 400, body: { error: 'The lesson has no such part' } };
  }

  await insertComment(c.get('databaseClient').db, { lessonId, ...comment });
  enqueueLessonJob(c.get('queueClient'));
  return { status: 201, body: (await getLesson(c, lessonId)) ?? lesson };
}
