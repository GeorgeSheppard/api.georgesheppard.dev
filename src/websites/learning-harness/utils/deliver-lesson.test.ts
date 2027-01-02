import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseClient } from '@core/database/client.js';
import { createMockEmailClient } from '@test/mocks/email.js';
import type { LessonRow, NewLesson } from '../queries/lessons.js';
import { deliverLesson } from './deliver-lesson.js';

vi.mock('../queries/lessons.js');
import { insertLesson, markLessonEmailed } from '../queries/lessons.js';

vi.mock('../queries/delivery.js');
import { findDelivery } from '../queries/delivery.js';

const lesson: NewLesson = {
  userId: 'test-learner',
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
const db = {} as DatabaseClient['db'];

describe('deliverLesson', () => {
  const emailClient = createMockEmailClient();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(findDelivery).mockResolvedValue({
      userId: 'test-learner',
      sendTo: 'learner@example.com',
      lessonRequested: false,
    });
    vi.mocked(insertLesson).mockResolvedValue({ id: lessonId, ...lesson } as LessonRow);
  });

  it('emails the learner with escaped content and the quiz link', async () => {
    await deliverLesson(db, emailClient, lesson);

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
    await deliverLesson(db, emailClient, { ...lesson, userId: 'someone-else' });
    expect(insertLesson).toHaveBeenCalled();
    expect(emailClient.sendHtmlEmail).not.toHaveBeenCalled();
  });

  it('stores without emailing while delivery is stopped', async () => {
    vi.mocked(findDelivery).mockResolvedValue({
      userId: 'test-learner',
      sendTo: null,
      lessonRequested: false,
    });
    await deliverLesson(db, emailClient, lesson);
    expect(insertLesson).toHaveBeenCalled();
    expect(emailClient.sendHtmlEmail).not.toHaveBeenCalled();
  });

  it('keeps the lesson when the email fails', async () => {
    vi.mocked(emailClient.sendHtmlEmail).mockRejectedValueOnce(new Error('Mailgun down'));
    await deliverLesson(db, emailClient, lesson);
    expect(insertLesson).toHaveBeenCalled();
    expect(markLessonEmailed).not.toHaveBeenCalled();
  });
});
