import { describe, expect, it } from 'vitest';
import { buildQuizUrl } from './deliver-lesson.js';

describe('buildQuizUrl', () => {
  it('links to the website when there is one, otherwise to the built-in quiz page', () => {
    expect(buildQuizUrl('abc', 'https://lessons.example.com')).toBe(
      'https://lessons.example.com/lessons/abc'
    );
    expect(buildQuizUrl('abc')).toBe('http://localhost:3001/learning-harness/quiz/abc');
  });
});
