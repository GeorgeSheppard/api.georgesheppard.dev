import { enqueueLessonJob } from '@core/queue/client.js';
import type { ContextWithUserId } from '@core/types/context.js';
import { insertLessonResponse } from '../../queries/lessons.js';
import type { LessonResponse } from '../../schemas.js';
import { answersMatchQuestions } from '../../utils/lesson.js';
import { getLesson } from '../get-lesson/get-lesson.js';

export type SubmitResponseResult =
  | { status: 204 }
  | { status: 400 | 404 | 409; body: { error: string } };

export async function submitResponse(
  c: ContextWithUserId,
  lessonId: string,
  response: LessonResponse
): Promise<SubmitResponseResult> {
  const lesson = await getLesson(c, lessonId);
  if (!lesson) return { status: 404, body: { error: 'Lesson not found' } };

  if (!answersMatchQuestions(lesson.questions, response, !!lesson.placementRound)) {
    return { status: 400, body: { error: 'Answers do not match the questions' } };
  }

  const inserted = await insertLessonResponse(c.get('databaseClient').db, lessonId, response);
  if (!inserted) return { status: 409, body: { error: 'This quiz was already submitted' } };

  // Marks the answers now, so the map is up to date before the next lesson
  enqueueLessonJob(c.get('queueClient'));
  return { status: 204 };
}
