import { z } from 'zod';
import type { DatabaseClient } from '@core/database/client.js';
import type { MapChange } from '@core/types/lesson.js';
import type { StructuredGenerator } from '@core/utils/claude-code-client.js';
import type { LessonWithResponse } from '../queries/lessons.js';
import { LessonQuestionSchema, TopicLinkSchema, TopicMap } from '../schemas.js';
import { toLesson, withoutPictures } from '../utils/lesson.js';
import { inSubject } from '../utils/topic-map.js';

export const LESSON_MODEL = 'claude-opus-5-6';

// Bump when a prompt or its inputs change, so lessons can be compared across versions
const PROMPT_VERSION = 10;
export const WRITTEN_BY = `${LESSON_MODEL} prompt-v${PROMPT_VERSION}`;

/** What every step works with. */
export interface Run {
  db: DatabaseClient['db'];
  generator: StructuredGenerator;
  userId: string;
}

export const TUTOR = `You are a private tutor for one learner. Each day they read a short lesson on an e-reader and answer its quiz on a website. You get JSON.`;

export const MAP = `The map holds lesson-sized topics. A link means that "to" builds on "from". Each topic's status is worked out from quiz answers by a fixed rule. "ready" means right once with at least 70% confidence, which opens the topics that build on it. "solid" means right again at least a week later. A wrong answer sets it back to "learning". A partly right answer does not count as right.`;

export const PURPOSE = `The preferences say what they want to learn and why, in their own words. Let the reason decide what to teach and how, not how a textbook or course would cover the subject:
- To use it at work: each topic is something to do, decide or judge there. Bring in theory only where a decision depends on it, and say which one.
- To pass an interview or exam: practise what it asks for, in its format, such as an open design question with trade-offs to defend.
- To understand or enjoy it: follow the ideas.
Their text may cover several subjects. Apply to each only the parts that fit it.`;

export const COMMENTS = `"comments" on a lesson are what the learner said about it: "unclear" is something they did not understand, "question" is a question and "problem" is something bad or wrong. "blockIndex" is the part of the lesson's "body" it is about, counted from 0. Without it, it is about the whole lesson. A part of the type "diagram" is a picture, and its "text" is the caption. "reply" is what a tutor has answered.`;

export const QUESTIONS = `- Ask questions that need the idea applied to a new situation, not recalled. Never reuse an example from the lesson or an earlier quiz.
- Wrong options should be mistakes a thoughtful person would make. Do not give the answer away.
- Put in "rightAnswer" the points an answer must contain to be right, decided now, before seeing any answer. The learner sees them after submitting, so write them as a short model answer.
- Write plain text in plain, direct British English: no Markdown, HTML, tables, images or links.`;

export const NewTopicSchema = z.object({
  id: z
    .string()
    .regex(/^[a-z0-9-]+$/)
    .max(60)
    .describe('Short and permanent, such as "comparison-groups"'),
  name: z.string().min(1).max(40).describe('One to four plain words'),
  summary: z.string().min(1).max(200).describe('What the learner will understand, in one sentence'),
  area: z
    .string()
    .min(1)
    .max(40)
    .describe('The group it belongs to inside the subject, shared by related topics'),
});

export const MapChangeSchema = z.object({
  topics: z.array(NewTopicSchema).max(8).describe('New topics, usually none'),
  addLinks: z.array(TopicLinkSchema),
  removeLinks: z.array(TopicLinkSchema),
  reason: z.string().describe('Why the map changes, or empty when it does not'),
});

export const QuizQuestionSchema = LessonQuestionSchema.required({ rightAnswer: true });

export const UNIQUE_IDS = [
  (questions: { id: string }[]) => new Set(questions.map(({ id }) => id)).size === questions.length,
  { message: 'Question ids must be unique' },
] as const;

export const TitleSchema = z.string().min(1).max(200);
export const DecisionSchema = z
  .string()
  .min(1)
  .describe('Why this lesson was chosen, citing the earlier answers it builds on');

/** A lesson as the tutor sees it: no pictures, and nothing about its making. */
export const forTutor = (row: LessonWithResponse) => ({
  ...withoutPictures(toLesson(row)),
  draft: undefined,
  check: undefined,
});

/** One subject in full, with only the names of what the learner is doing in the others. */
export const focusOn = (map: TopicMap, subject: string) => {
  const focused = inSubject(map, subject);
  const isInside = (topicId: string) => focused.topics.some(({ id }) => id === topicId);
  return {
    ...focused,
    links: map.links.filter(({ to }) => isInside(to)),
    topicsInOtherSubjects: map.topics
      .filter(({ id }) => !isInside(id))
      .map(({ id, name, subject, status }) => ({ id, name, subject, status })),
  };
};

export const withSubject = <T extends Omit<MapChange['topics'][number], 'subject'>>(
  change: { topics: T[] } & Omit<MapChange, 'topics'>,
  subject: string
) => ({
  ...change,
  topics: change.topics.map((topic) => ({ ...topic, subject })),
});
