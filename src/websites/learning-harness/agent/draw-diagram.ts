import { z } from 'zod';
import { logger } from '@core/telemetry/logger.js';
import type { LessonBlock } from '@core/types/lesson.js';
import type { StructuredGenerator } from '@core/utils/claude-code-client.js';
import { renderDiagram } from '../utils/diagram.js';
import { LESSON_MODEL } from './shared.js';
import type { LessonDraft } from './write-lesson.js';

const MAX_DRAFTS = 3;

export const DRAW_PROMPT = `You draw one diagram for a short lesson, as an SVG. You get JSON with what it "shows", the part of the lesson it "follows", and the lesson. When there is a "rejected" drawing, redraw it with each of its "problems" fixed.

It is read on a small greyscale e-reader and on a phone:
- Use viewBox="0 0 600 H", where H is at most 700 and no more than it needs, with 20 clear on every side. The picture is 600 wide on a white background.
- Use black, white and two or three clearly different greys. Never rely on colour. Lines are at least 2 wide.
- All text is at least 20 high, in font-family="sans-serif", and dark on a light fill. Few labels, one to four words each, in the same words as the lesson.
- A letter is about 0.6 times as wide as its font size. Work out the width of every label before you place it, split long ones over lines with <tspan>, and make boxes fit their text.
- Nothing overlaps: no line through text, and no label on top of another. Arrows end at the edge of what they point to.
- Use only <svg>, <defs>, <marker>, <g>, <path>, <rect>, <circle>, <ellipse>, <line>, <polyline>, <polygon>, <text> and <tspan>, with attributes. No <style>, scripts, images, links or fonts.

Show one idea, and leave out everything that does not help to see it. Use the lesson's own example and numbers, and draw anything with a scale to that scale. It shows nothing that the lesson does not say, and never the answer to a quiz question.

The "caption" is one or two plain sentences that say what it shows and what to notice. It also stands in for the picture where pictures are missing. Write plain text in British English.`;

export const LOOK_PROMPT = `You check a diagram before it is printed in a lesson for one learner. You see the finished picture, and get JSON with what it should show, its caption and the lesson. It will be about 9 cm wide on a greyscale e-reader.

Look at the picture itself, part by part:
- Can every label be read at that size? Is any text cut off, missing, shown as empty boxes, on top of something or crossed by a line?
- Does each arrow and line start and end where it should, and point the right way?
- Is what it shows correct, and the same as the lesson in words, numbers and order?
- Does the main point stand out, without decoration or parts that need explaining?
- Does it give away the answer to a quiz question?

List a problem only when it would mislead or slow down the learner. Say where it is and what to do about it. Leave out matters of taste.`;

export const DrawingSchema = z.object({
  svg: z.string().regex(/^\s*<svg[\s>]/),
  caption: z.string().min(1).max(300).describe('What it shows and what to notice'),
});

type Drawing = z.infer<typeof DrawingSchema>;

export const LookSchema = z.object({
  problems: z
    .array(z.string().min(1).max(300))
    .max(6)
    .describe('What must change, usually nothing'),
});

const aboutDiagram = ({ diagram, body, questions }: LessonDraft) => ({
  shows: diagram?.shows,
  follows: body[diagram?.afterBlock ?? 0]?.text,
  lesson: { body: body.map(({ text }) => text), questions },
});

const buildDrawPrompt = (lesson: LessonDraft, rejected?: Drawing & { problems: string[] }) =>
  JSON.stringify({ ...aboutDiagram(lesson), rejected });

const buildLookPrompt = (lesson: LessonDraft, caption: string) =>
  JSON.stringify({ ...aboutDiagram(lesson), caption });

/** Draws the lesson's diagram until a second look finds nothing wrong, or gives up on it. */
async function drawDiagram(
  generator: StructuredGenerator,
  lesson: LessonDraft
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
  lesson: LessonDraft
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
