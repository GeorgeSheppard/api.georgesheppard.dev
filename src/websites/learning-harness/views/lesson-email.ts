import { html, raw } from 'hono/html';
import QRCode from 'qrcode';
import type { LessonBlock } from '@core/types/lesson.js';
import type { LessonRow } from '../queries/lessons.js';

export const diagramFilename = (blockIndex: number) => `diagram-${blockIndex}.png`;

function renderLessonBody(blocks: LessonBlock[], lessonUrl: string) {
  const sections: (LessonBlock & { index: number })[][] = [];
  for (const [index, block] of blocks.entries()) {
    const previous = sections.at(-1);
    if (block.type === 'li' && previous?.[0].type === 'li') previous.push({ ...block, index });
    else sections.push([{ ...block, index }]);
  }

  return sections.map((section) => {
    const [{ type, text, png, index }] = section;
    if (type === 'li')
      return html`<ul>
        ${section.map((item) => html`<li>${item.text}</li>`)}
      </ul>`;
    if (type === 'diagram' && png)
      // E-readers can drop pictures, so the caption says what it shows and where else it is
      return html`<figure>
        <img src="cid:${diagramFilename(index)}" alt="Diagram" width="600" />
        <figcaption>${text} <a href="${lessonUrl}">Diagram online</a></figcaption>
      </figure>`;
    return type === 'h2' ? html`<h2>${text}</h2>` : html`<p>${text}</p>`;
  });
}

export async function renderLessonEmail(
  lesson: Pick<LessonRow, 'title' | 'openingQuestions' | 'body' | 'questions' | 'check'>,
  quizUrl: string
): Promise<string> {
  // Inline, so the lesson needs no connection on the e-reader
  const qrCode = await QRCode.toString(quizUrl, { type: 'svg', width: 300, margin: 4 });

  const page = await html`<!doctype html>
    <html lang="en-GB">
      <head>
        <meta charset="utf-8" />
        <title>${lesson.title}</title>
      </head>
      <body>
        <article>
          <h1>${lesson.title}</h1>
          ${!!lesson.check?.problems.length &&
          html`<p>A check before sending found problems that a rewrite did not fix:</p>
            <ul>
              ${lesson.check.problems.map((problem) => html`<li>${problem}</li>`)}
            </ul>`}
          ${lesson.openingQuestions.length > 0 &&
          html`<h2>Before you read</h2>
            <p>Answer these in your head first.</p>
            <ol>
              ${lesson.openingQuestions.map((question) => html`<li>${question}</li>`)}
            </ol>
            <hr />`}
          ${renderLessonBody(lesson.body, quizUrl)}
          <h2>Quiz</h2>
          <p>
            Think these through, then answer online. You will also be asked how confident you are.
            The next lesson is written from what you send.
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
          <p>
            Scan this with your phone to answer. You can also ask about the lesson there, or say
            what was unclear or bad, without doing the quiz.
          </p>
          <div>${raw(qrCode)}</div>
          <p>Or go to <a href="${quizUrl}">${quizUrl}</a></p>
        </article>
      </body>
    </html>`;
  return page.toString();
}
