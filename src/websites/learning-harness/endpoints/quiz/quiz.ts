import type { Context } from 'hono';
import type { LessonQuestion } from '@core/types/lesson.js';
import { findLesson, insertLessonResponse, LessonWithResponse } from '../../queries/lessons.js';
import { LessonResponse, LessonResponseSchema } from '../../schemas.js';

export type QuizForm = Record<string, unknown>;

export type SubmitQuizResult = { status: 303 } | { status: 400 } | { status: 404 };

export function getQuiz(c: Context, lessonId: string): Promise<LessonWithResponse | null> {
  return findLesson(c.get('databaseClient').db, lessonId);
}

export function parseQuizForm(questions: LessonQuestion[], form: QuizForm): LessonResponse | null {
  const field = (name: string) => {
    const value = form[name];
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  };

  const hasInvalidChoice = questions.some(
    ({ id, options }) => options && !options.includes(field(`${id}-choice`) ?? '')
  );
  if (hasInvalidChoice) return null;

  const result = LessonResponseSchema.safeParse({
    answers: questions.map(({ id, options }) => ({
      questionId: id,
      choice: options && field(`${id}-choice`),
      text: field(`${id}-text`) ?? '',
      confidence: field(`${id}-confidence`),
      unclear: field(`${id}-unclear`),
    })),
    level: field('level'),
    nextRequest: field('nextRequest'),
  });
  return result.success ? result.data : null;
}

export async function submitQuiz(
  c: Context,
  lessonId: string,
  form: QuizForm
): Promise<SubmitQuizResult> {
  const found = await getQuiz(c, lessonId);
  if (!found) return { status: 404 };

  const response = parseQuizForm(found.lesson.questions, form);
  if (!response) return { status: 400 };

  // A second submission keeps the first answers, so a double tap can't overwrite them
  await insertLessonResponse(c.get('databaseClient').db, lessonId, response);
  return { status: 303 };
}
