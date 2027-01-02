import { describe, expect, it } from 'vitest';
import type { LessonAnswer } from '@core/types/lesson.js';
import { LessonAnswerSchema } from '../schemas.js';
import { answersMatchQuestions } from './lesson.js';

const questions = [
  { id: 'q1', prompt: 'Pick', options: ['A', 'B'] },
  { id: 'q2', prompt: 'Why?' },
];
const q1: LessonAnswer = { questionId: 'q1', choice: 'B', text: '', confidence: 90 };
const q2: LessonAnswer = { questionId: 'q2', text: 'Because', confidence: 10 };

describe('answersMatchQuestions', () => {
  it.each([
    ['every question answered', [q1, q2], true],
    ['a missing answer', [q1], false],
    ['a missing choice', [{ ...q1, choice: undefined }, q2], false],
    ['a choice that was not offered', [{ ...q1, choice: 'C' }, q2], false],
    ['an unknown question', [q1, { ...q2, questionId: 'q3' }], false],
  ])('given %s', (_case, answers, expected) => {
    expect(answersMatchQuestions(questions, { answers })).toBe(expected);
  });
});

describe('LessonAnswerSchema', () => {
  it('converts answers stored with a worded confidence', () => {
    expect(
      LessonAnswerSchema.parse({ ...q2, confidence: 'Fairly sure', unclear: 'How many?' })
    ).toEqual({ questionId: 'q2', text: 'Because\n\nUnclear: How many?', confidence: 75 });
  });

  it.each([-1, 101, 50.5, 'Sure'])('rejects a confidence of %s', (confidence) => {
    expect(LessonAnswerSchema.safeParse({ ...q1, confidence }).success).toBe(false);
  });
});
