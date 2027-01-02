import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockContext } from '@test/utils/mock-context.js';
import type { LessonWithResponse } from '../../queries/lessons.js';
import { parseQuizForm, submitQuiz } from './quiz.js';

vi.mock('../../queries/lessons.js');
import { findLesson, insertLessonResponse } from '../../queries/lessons.js';

const questions = [
  { id: 'q1', prompt: 'Pick', options: ['A', 'B'] },
  { id: 'q2', prompt: 'Why?' },
];

const validForm = {
  'q1-choice': 'B',
  'q1-confidence': 'Certain',
  'q2-text': ' because ',
  'q2-confidence': 'Guessing',
  'q2-unclear': 'the maths',
  level: 'Too hard',
  nextRequest: '',
};

const expected = {
  answers: [
    { questionId: 'q1', choice: 'B', text: '', confidence: 'Certain' },
    { questionId: 'q2', text: 'because', confidence: 'Guessing', unclear: 'the maths' },
  ],
  level: 'Too hard',
};

describe('parseQuizForm', () => {
  it('maps fields to answers', () => {
    expect(parseQuizForm(questions, validForm)).toEqual(expected);
  });

  it.each([
    ['a choice that was not offered', { 'q1-choice': 'C' }],
    ['a missing choice', { 'q1-choice': undefined }],
    ['a missing confidence', { 'q2-confidence': undefined }],
    ['an unknown confidence', { 'q2-confidence': 'Maybe' }],
    ['an overlong answer', { 'q2-text': 'x'.repeat(5001) }],
  ])('rejects %s', (_case, change) => {
    expect(parseQuizForm(questions, { ...validForm, ...change })).toBeNull();
  });
});

describe('submitQuiz', () => {
  const db = {};
  const context = () => createMockContext({ databaseClient: { db } });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(findLesson).mockResolvedValue({
      lesson: { questions },
      response: null,
    } as LessonWithResponse);
  });

  it('stores valid answers', async () => {
    expect(await submitQuiz(context(), 'lesson', validForm)).toEqual({ status: 303 });
    expect(insertLessonResponse).toHaveBeenCalledWith(db, 'lesson', expected);
  });

  it('returns 400 without storing when incomplete', async () => {
    expect(await submitQuiz(context(), 'lesson', {})).toEqual({ status: 400 });
    expect(insertLessonResponse).not.toHaveBeenCalled();
  });

  it('returns 404 for an unknown lesson', async () => {
    vi.mocked(findLesson).mockResolvedValue(null);
    expect(await submitQuiz(context(), 'lesson', validForm)).toEqual({ status: 404 });
  });
});
