import type { LessonQuestion } from '@core/types/lesson.js';
import type { LessonWithResponse } from '../queries/lessons.js';
import { Lesson, LessonResponse, LessonSchema } from '../schemas.js';

export function toLesson({ lesson, response }: LessonWithResponse): Lesson {
  return LessonSchema.parse({
    ...lesson,
    topicId: lesson.topicId ?? undefined,
    purpose: lesson.purpose ?? undefined,
    questions: response
      ? lesson.questions
      : lesson.questions.map((question) => ({ ...question, rightAnswer: undefined })),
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
  });
}

export function answersMatchQuestions(
  questions: LessonQuestion[],
  { answers }: LessonResponse
): boolean {
  return (
    answers.length === questions.length &&
    questions.every(({ id, options }) => {
      const answer = answers.find(({ questionId }) => questionId === id);
      if (!answer) return false;
      return options
        ? answer.choice !== undefined && options.includes(answer.choice)
        : answer.choice === undefined;
    })
  );
}
