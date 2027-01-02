import { OpenAPIHono } from '@hono/zod-openapi';
import { bodyLimit } from 'hono/body-limit';
import { renderMessagePage, renderQuizPage } from '../../views/quiz-page.js';
import { getQuiz, submitQuiz } from './quiz.js';

// The unguessable lesson id in the emailed link is the credential, so this opens on any device
const QUIZ_PATH =
  '/learning-harness/quiz/:id{[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}}' as const;

const notFoundPage = () =>
  renderMessagePage('Quiz not found', 'Check the link in the lesson and try again.');

export function registerQuizRoutes(app: OpenAPIHono) {
  app.get(QUIZ_PATH, async (c) => {
    const quiz = await getQuiz(c, c.req.param('id'));
    return quiz ? c.html(renderQuizPage(quiz)) : c.html(notFoundPage(), 404);
  });

  app.post(QUIZ_PATH, bodyLimit({ maxSize: 256 * 1024 }), async (c) => {
    const { status } = await submitQuiz(c, c.req.param('id'), await c.req.parseBody());
    switch (status) {
      case 303:
        return c.redirect(c.req.path, 303);
      case 400:
        return c.html(
          renderMessagePage(
            'Not sent yet',
            'Each question needs an answer and how sure you are. Go back to finish it.'
          ),
          400
        );
      case 404:
        return c.html(notFoundPage(), 404);
    }
  });
}
