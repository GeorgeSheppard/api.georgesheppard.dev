import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContextWithUserId } from '@core/types/context.js';
import { createMockContext } from '@test/utils/mock-context.js';
import { createMockEmailClient } from '@test/mocks/email.js';
import type { LessonRow } from '../../queries/lessons.js';
import { createLesson, CreateLessonRequest, CreateLessonRequestSchema } from './create-lesson.js';

vi.mock('../../queries/lessons.js');
import { insertLesson, markLessonEmailed } from '../../queries/lessons.js';

vi.mock('../../queries/delivery.js');
import { findDelivery } from '../../queries/delivery.js';

const request: CreateLessonRequest = {
  title: 'Feedback & delay',
  openingQuestions: ['What slows a loop?'],
  body: [
    { type: 'p', text: '<script>x</script>' },
    { type: 'li', text: 'one' },
    { type: 'li', text: 'two' },
  ],
  questions: [{ id: 'q1', prompt: 'Pick', options: ['A', 'B'] }],
  decision: 'First lesson',
};
const lessonId = '550e8400-e29b-41d4-a716-446655440000';
const quizUrl = `https://learning-harness.georgesheppard.dev/lessons/${lessonId}`;

describe('createLesson', () => {
  const emailClient = createMockEmailClient();
  const context = (userId: string) =>
    createMockContext<ContextWithUserId>({ userId, databaseClient: { db: {} }, emailClient });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(findDelivery).mockResolvedValue({
      userId: 'test-learner',
      sendTo: 'learner@example.com',
      lessonRequested: false,
    });
    vi.mocked(insertLesson).mockResolvedValue({ id: lessonId, ...request } as LessonRow);
  });

  it('emails the learner with escaped content and the quiz link', async () => {
    expect(await createLesson(context('test-learner'), request)).toEqual({
      lessonId,
      quizUrl,
      emailed: true,
    });

    const [email] = vi.mocked(emailClient.sendHtmlEmail).mock.calls[0];
    expect(email.to).toEqual(['learner@example.com']);
    expect(email.html).toContain('&lt;script&gt;');
    expect(email.html).toMatch(/<ul>\s*<li>one<\/li><li>two<\/li>\s*<\/ul>/);
    expect(email.html.indexOf('What slows a loop?')).toBeLessThan(email.html.indexOf('&lt;script'));
    expect(email.html).toContain('What slows a loop?');
    expect(email.html).toContain(`href="${quizUrl}"`);
    expect(email.html).toContain('<svg');
    expect(markLessonEmailed).toHaveBeenCalled();
  });

  it('stores without emailing for any other user', async () => {
    const result = await createLesson(context('someone-else'), request);
    expect(result.emailed).toBe(false);
    expect(insertLesson).toHaveBeenCalled();
    expect(emailClient.sendHtmlEmail).not.toHaveBeenCalled();
  });

  it('stores without emailing while delivery is stopped', async () => {
    vi.mocked(findDelivery).mockResolvedValue({
      userId: 'test-learner',
      sendTo: null,
      lessonRequested: false,
    });
    expect((await createLesson(context('test-learner'), request)).emailed).toBe(false);
    expect(emailClient.sendHtmlEmail).not.toHaveBeenCalled();
  });

  it('keeps the lesson when the email fails', async () => {
    vi.mocked(emailClient.sendHtmlEmail).mockRejectedValueOnce(new Error('Mailgun down'));
    expect(await createLesson(context('test-learner'), request)).toEqual({
      lessonId,
      quizUrl,
      emailed: false,
    });
    expect(markLessonEmailed).not.toHaveBeenCalled();
  });

  it('rejects duplicate question ids', () => {
    const questions = [request.questions[0], request.questions[0]];
    expect(CreateLessonRequestSchema.safeParse({ ...request, questions }).success).toBe(false);
  });
});
