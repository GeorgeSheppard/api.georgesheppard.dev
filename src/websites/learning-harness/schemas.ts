import { z } from 'zod';

export const LESSON_LEVELS = ['Too easy', 'About right', 'Too hard'] as const;

export const ANSWER_RESULTS = ['right', 'partly', 'wrong'] as const;
export const TOPIC_STATUSES = ['new', 'learning', 'solid'] as const;

export const LessonBlockSchema = z.object({
  type: z.enum(['p', 'h2', 'li']),
  text: z.string().min(1),
});

export const LessonQuestionSchema = z.object({
  id: z.string().regex(/^[a-z0-9]+$/),
  prompt: z.string().min(1),
  options: z.array(z.string().min(1)).min(2).optional(),
});

// Answers used to have a worded confidence and a separate note on what was unclear
const WORDED_CONFIDENCE = { Guessing: 10, Unsure: 40, 'Fairly sure': 75, Certain: 100 } as const;
const WordedAnswerSchema = z.object({
  questionId: z.string(),
  choice: z.string().optional(),
  text: z.string(),
  confidence: z.enum(['Guessing', 'Unsure', 'Fairly sure', 'Certain']),
  unclear: z.string().optional(),
});

function upgradeAnswer(answer: unknown): unknown {
  const worded = WordedAnswerSchema.safeParse(answer);
  if (!worded.success) return answer;
  const { text, confidence, unclear, ...rest } = worded.data;
  return {
    ...rest,
    text: [text, unclear && `Unclear: ${unclear}`].filter(Boolean).join('\n\n'),
    confidence: WORDED_CONFIDENCE[confidence],
  };
}

export const LessonAnswerSchema = z.preprocess(
  upgradeAnswer,
  z.object({
    questionId: z.string(),
    choice: z.string().optional(),
    text: z.string().max(10_100).describe("The learner's thinking, or their whole answer"),
    confidence: z.number().int().min(0).max(100).describe('Percentage'),
  })
);

export const LessonFeedbackSchema = z.object({
  overall: z.string().min(1),
  byQuestion: z.record(z.string(), z.string()).describe('Feedback keyed by question id'),
});

export const LessonResponseSchema = z.object({
  answers: z.array(LessonAnswerSchema),
  level: z.enum(LESSON_LEVELS).optional(),
  nextRequest: z.string().max(5000).optional(),
});

export type LessonResponse = z.infer<typeof LessonResponseSchema>;

export const LessonSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(['lesson', 'quiz']).describe('A quiz has no body'),
  topicId: z.string().optional(),
  title: z.string(),
  body: z.array(LessonBlockSchema),
  questions: z.array(LessonQuestionSchema),
  decision: z.string(),
  createdUtc: z.string(),
  emailed: z.boolean(),
  response: LessonResponseSchema.extend({
    submittedUtc: z.string(),
    feedback: LessonFeedbackSchema.optional(),
  }).optional(),
});

export type Lesson = z.infer<typeof LessonSchema>;

export const TopicLinkSchema = z
  .object({ from: z.string(), to: z.string() })
  .describe('"to" builds on "from"');

export const TopicSchema = z.object({
  id: z.string(),
  name: z.string(),
  summary: z.string(),
  area: z.string(),
  status: z
    .enum(TOPIC_STATUSES)
    .describe('Worked out from the quiz answers; "new" until a lesson or answer touches it'),
  ready: z.boolean().describe('Not solid yet, and everything it builds on is solid'),
  lessonRequested: z.boolean(),
  quizRequested: z.boolean().describe('A quiz is being written'),
  openQuizId: z.string().uuid().optional().describe('A written quiz waiting for answers'),
  evidence: z
    .array(
      z.object({
        lessonId: z.string().uuid(),
        result: z.enum(ANSWER_RESULTS),
        confidence: z.number().int().min(0).max(100),
        note: z.string(),
        answeredUtc: z.string(),
      })
    )
    .describe('What quiz answers showed, oldest first'),
});

export const TopicMapSchema = z.object({
  topics: z.array(TopicSchema),
  links: z.array(TopicLinkSchema),
});

export type Topic = z.infer<typeof TopicSchema>;
export type TopicMap = z.infer<typeof TopicMapSchema>;

export const ErrorSchema = z.object({ error: z.string() });
