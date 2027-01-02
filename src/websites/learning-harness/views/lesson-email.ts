import { html } from 'hono/html';
import type { LessonRow } from '../queries/lessons.js';
import { renderLessonBody } from './lesson-body.js';

export async function renderLessonEmail(
  lesson: Pick<LessonRow, 'title' | 'body' | 'questions'>,
  quizUrl: string
): Promise<string> {
  const page = await html`<!doctype html>
    <html lang="en-GB">
      <head>
        <meta charset="utf-8" />
        <title>${lesson.title}</title>
      </head>
      <body>
        <article>
          <h1>${lesson.title}</h1>
          ${renderLessonBody(lesson.body)}
          <h2>Quiz</h2>
          <p>
            Think these through, then answer online. You will also be asked how sure you are and
            what is unclear. The next lesson is written from what you send.
          </p>
          <ol>
            ${lesson.questions.map(
              ({ prompt, options }) =>
                html`<li>
                  ${prompt}${options &&
                  html`<ul>
                    ${options.map((option) => html`<li>${option}</li>`)}
                  </ul>`}
                </li>`
            )}
          </ol>
          <p>Answer at <a href="${quizUrl}">${quizUrl}</a></p>
        </article>
      </body>
    </html>`;
  return page.toString();
}
