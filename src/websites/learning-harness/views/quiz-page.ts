import { html, raw } from 'hono/html';
import type { LessonQuestion } from '@core/types/lesson.js';
import type { LessonResponseRow, LessonRow, LessonWithResponse } from '../queries/lessons.js';
import { CONFIDENCE_LEVELS, LESSON_LEVELS } from '../schemas.js';
import { renderLessonBody } from './lesson-body.js';

type Content = ReturnType<typeof html> | ReturnType<typeof html>[];

const STYLES = `
:root{color-scheme:light dark}
body{margin:0 auto;max-width:42rem;padding:1.25rem 1.25rem 4rem;font:1.06rem/1.55 Georgia,serif;overflow-wrap:break-word}
h1{font-size:2rem;line-height:1.15}h2{font-size:1.25rem;line-height:1.35;margin:0 0 1rem}
section{border-top:1px solid;padding:1.5rem 0}details h2{margin-top:1.5rem}summary{padding:1rem 0;cursor:pointer}
fieldset{border:0;margin:0 0 1rem;padding:0}legend{padding:0}fieldset label{display:block;padding:.6rem 0}
input{width:1.2rem;height:1.2rem;margin:0 .6rem 0 0;vertical-align:-.2rem}
textarea{box-sizing:border-box;display:block;width:100%;min-height:6rem;margin:.4rem 0 1rem;padding:.6rem;font:inherit}
button{width:100%;padding:1rem;font:inherit;font-weight:bold;cursor:pointer}
.answer{white-space:pre-wrap}`;

const layout = (title: string, content: Content) =>
  html`<!doctype html>
    <html lang="en-GB">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <title>${title}</title>
        <style>
          ${raw(STYLES)}
        </style>
      </head>
      <body>
        <h1>${title}</h1>
        ${content}
      </body>
    </html>`;

const radios = (name: string, legend: string, options: readonly string[], required: boolean) =>
  html`<fieldset>
    <legend>${legend}</legend>
    ${options.map(
      (option) =>
        html`<label
          ><input
            type="radio"
            name="${name}"
            value="${option}"
            ${required ? 'required' : ''}
          />${option}</label
        >`
    )}
  </fieldset>`;

const textBox = (name: string, label: string) =>
  html`<label>${label}<textarea name="${name}" maxlength="5000"></textarea></label>`;

const questionFields = ({ id, prompt, options }: LessonQuestion, index: number) =>
  html`<section>
    <h2>${index + 1}. ${prompt}</h2>
    ${options && radios(`${id}-choice`, 'Pick the best answer', options, true)}
    ${textBox(`${id}-text`, options ? 'Why that one?' : 'Your answer')}
    ${radios(`${id}-confidence`, 'How sure are you?', CONFIDENCE_LEVELS, true)}
    ${textBox(`${id}-unclear`, 'What is unclear, or why are you not confident? (optional)')}
  </section>`;

const quizForm = (lesson: LessonRow) => html`
  <details>
    <summary>Read the lesson again</summary>
    ${renderLessonBody(lesson.body)}
  </details>
  <form method="post">
    ${lesson.questions.map(questionFields)}
    <section>
      ${radios('level', 'How was the level?', LESSON_LEVELS, false)}
      ${textBox('nextRequest', 'Anything you want more of, or explained again? (optional)')}
    </section>
    <button type="submit">Send answers</button>
  </form>
`;

const submitted = (lesson: LessonRow, { answers, feedback }: LessonResponseRow) => html`
  <p class="answer">
    ${feedback?.overall ?? 'Sent. Your next lesson will be written from these answers.'}
  </p>
  ${lesson.questions.map(({ id, prompt }, index) => {
    const answer = answers.find(({ questionId }) => questionId === id);
    return html`<section>
      <h2>${index + 1}. ${prompt}</h2>
      ${answer &&
      html`${answer.choice && html`<p>${answer.choice}</p>`}
        <p class="answer">${answer.text}</p>
        <p>You were: ${answer.confidence.toLowerCase()}</p>
        ${answer.unclear && html`<p class="answer">Unclear: ${answer.unclear}</p>`}`}
      ${feedback?.byQuestion[id] &&
      html`<p class="answer"><strong>Feedback:</strong> ${feedback.byQuestion[id]}</p>`}
    </section>`;
  })}
`;

export const renderQuizPage = ({ lesson, response }: LessonWithResponse) =>
  layout(lesson.title, response ? submitted(lesson, response) : quizForm(lesson));

export const renderMessagePage = (title: string, message: string) =>
  layout(title, html`<p>${message}</p>`);
