import type { ContextWithUserId } from '@core/types/context.js';
import { saveDraft as storeDraft } from '../../queries/lessons.js';
import type { QuizDraft } from '../../schemas.js';
import { getLesson } from '../get-lesson/get-lesson.js';

export type SaveDraftResult = { status: 204 } | { status: 404 | 409; body: { error: string } };

export async function saveDraft(
  c: ContextWithUserId,
  lessonId: string,
  draft: QuizDraft
): Promise<SaveDraftResult> {
  const lesson = await getLesson(c, lessonId);
  if (!lesson) return { status: 404, body: { error: 'Lesson not found' } };
  if (lesson.response) return { status: 409, body: { error: 'This quiz was already submitted' } };

  await storeDraft(c.get('databaseClient').db, lessonId, draft);
  return { status: 204 };
}
