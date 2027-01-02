import { html } from 'hono/html';
import type { LessonBlock } from '@core/types/lesson.js';

export function renderLessonBody(blocks: LessonBlock[]) {
  const sections: LessonBlock[][] = [];
  for (const block of blocks) {
    const previous = sections.at(-1);
    if (block.type === 'li' && previous?.[0].type === 'li') previous.push(block);
    else sections.push([block]);
  }

  return sections.map((section) => {
    const [{ type, text }] = section;
    if (type === 'li')
      return html`<ul>
        ${section.map((item) => html`<li>${item.text}</li>`)}
      </ul>`;
    return type === 'h2' ? html`<h2>${text}</h2>` : html`<p>${text}</p>`;
  });
}
