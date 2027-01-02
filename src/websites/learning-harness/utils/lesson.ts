import type { LessonQuestion } from '@core/types/lesson.js';
import type { LessonWithResponse } from '../queries/lessons.js';
import { Lesson, LessonResponse, LessonSchema } from '../schemas.js';

export function toLesson({ lesson, response, comments }: LessonWithResponse): Lesson {
  return LessonSchema.parse({
    ...lesson,
    topicId: lesson.topicId ?? undefined,
    subject: lesson.subject ?? undefined,
    placementRound: lesson.placementRound ?? undefined,
    draft: (!response && lesson.draft) || undefined,
    purpose: lesson.purpose ?? undefined,
    check: lesson.check ?? undefined,
    questions: response
      ? lesson.questions
      : lesson.questions.map((question) => ({ ...question, rightAnswer: undefined })),
    createdUtc: lesson.createdUtc.toISOString(),
    emailed: lesson.emailedUtc !== null,
    comments: comments.map((comment) => ({
      ...comment,
      blockIndex: comment.blockIndex ?? undefined,
      reply: comment.reply ?? undefined,
      createdUtc: comment.createdUtc.toISOString(),
    })),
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

export const withoutPictures = (lesson: Lesson): Lesson => ({
  ...lesson,
  body: lesson.body.map((block) => ({ ...block, png: undefined })),
});

export function answersMatchQuestions(
  questions: LessonQuestion[],
  { answers }: LessonResponse,
  canSkip = false
): boolean {
  return (
    answers.length === questions.length &&
    questions.every(({ id, options }) => {
      const answer = answers.find(({ questionId }) => questionId === id);
      if (!answer) return false;
      if (answer.notKnown) return canSkip && answer.choice === undefined;
      return options
        ? answer.choice !== undefined && options.includes(answer.choice)
        : answer.choice === undefined;
    })
  );
}
