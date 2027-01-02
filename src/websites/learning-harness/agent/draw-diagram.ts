import { logger } from '@core/telemetry/logger.js';
import type { LessonBlock } from '@core/types/lesson.js';
import type { StructuredGenerator } from '@core/utils/claude-code-client.js';
import { renderDiagram } from '../utils/diagram.js';
import {
  buildDrawPrompt,
  buildLookPrompt,
  DRAW_PROMPT,
  Drawing,
  DrawingSchema,
  LESSON_MODEL,
  LOOK_PROMPT,
  LookSchema,
  NextLesson,
} from './prompt.js';

const MAX_DRAFTS = 3;

/** Draws the lesson's diagram until a second look finds nothing wrong, or gives up on it. */
async function drawDiagram(
  generator: StructuredGenerator,
  lesson: NextLesson['lesson']
): Promise<LessonBlock | undefined> {
  let rejected: (Drawing & { problems: string[] }) | undefined;
  for (let draft = 0; draft < MAX_DRAFTS; draft++) {
    const drawing = await generator.generate({
      model: LESSON_MODEL,
      system: DRAW_PROMPT,
      prompt: buildDrawPrompt(lesson, rejected),
      schema: DrawingSchema,
    });
    let png: string;
    try {
      png = renderDiagram(drawing.svg);
    } catch (error) {
      rejected = { ...drawing, problems: [`It could not be drawn: ${error}`] };
      continue;
    }
    const { problems } = await generator.generate({
      model: LESSON_MODEL,
      system: LOOK_PROMPT,
      prompt: buildLookPrompt(lesson, drawing.caption),
      images: [png],
      schema: LookSchema,
    });
    if (!problems.length) return { type: 'diagram', text: drawing.caption, png };
    rejected = { ...drawing, problems };
  }
  logger.warn(`Lesson sent without its diagram: ${rejected?.problems.join(' ')}`);
}

/** The lesson's body with its diagram, when it has one that turned out well. */
export async function illustrate(
  generator: StructuredGenerator,
  lesson: NextLesson['lesson']
): Promise<LessonBlock[]> {
  if (!lesson.diagram) return lesson.body;
  try {
    const diagram = await drawDiagram(generator, lesson);
    if (!diagram) return lesson.body;
    const split = lesson.diagram.afterBlock + 1;
    return [...lesson.body.slice(0, split), diagram, ...lesson.body.slice(split)];
  } catch (error) {
    // The lesson makes sense without it
    logger.error('Failed to draw a diagram:', error);
    return lesson.body;
  }
}
