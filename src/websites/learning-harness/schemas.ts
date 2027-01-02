import { z } from 'zod';

export const LESSON_LEVELS = ['Too easy', 'About right', 'Too hard'] as const;

export const ANSWER_RESULTS = ['right', 'partly', 'wrong'] as const;
export const TOPIC_STATUSES = ['new', 'learning', 'ready', 'solid'] as const;
export const LESSON_PURPOSES = ['new-topic', 'review', 'apply'] as const;

export const COMMENT_KINDS = ['unclear', 'question', 'problem'] as const;

export const LessonBlockSchema = z.object({
  type: z.enum(['p', 'h2', 'li']),
  text: z.string().min(1),
});

export const LessonQuestionSchema = z.object({
  id: z.string().regex(/^[a-z0-9]+$/),
  prompt: z.string().min(1),
  options: z.array(z.string().min(1)).min(2).optional(),
  topicIds: z.array(z.string()).optional().describe('The topics it tests'),
  rightAnswer: z
    .string()
    .min(1)
    .optional()
    .describe('What a right answer must contain. Hidden from the learner until they submit'),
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
    notKnown: z
      .boolean()
      .optional()
      .describe('Has not learned this yet, in place of an answer. Only in a placement quiz'),
  })
);

const QUIZ_COMMENTS = {
  level: z.enum(LESSON_LEVELS).optional(),
  nextRequest: z.string().max(5000).optional(),
};

export const QuizDraftSchema = z.object({
  answers: z
    .array(
      z.object({
        questionId: z.string().max(100),
        choice: z.string().max(5000).optional(),
        text: z.string().max(10_100).optional(),
        confidence: z.number().int().min(0).max(100).optional(),
        notKnown: z.boolean().optional(),
      })
    )
    .max(100),
  ...QUIZ_COMMENTS,
});

export type QuizDraft = z.infer<typeof QuizDraftSchema>;

export const LessonFeedbackSchema = z.object({
  overall: z.string().min(1),
  byQuestion: z.record(z.string(), z.string()).describe('Feedback keyed by question id'),
});

export const LessonResponseSchema = z.object({
  answers: z.array(LessonAnswerSchema),
  ...QUIZ_COMMENTS,
});

export type LessonResponse = z.infer<typeof LessonResponseSchema>;

export const LessonCommentSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(COMMENT_KINDS),
  blockIndex: z
    .number()
    .int()
    .optional()
    .describe('The part of the body it is about. Unset when it is about the whole lesson'),
  text: z.string(),
  createdUtc: z.string(),
  reply: z.string().optional().describe('Unset while it is being written'),
  corrections: z
    .array(
      z.object({
        blockIndex: z.number().int(),
        was: z.string().describe('The text before it was corrected'),
      })
    )
    .describe('Parts of the body that were corrected because of this comment'),
});

export const LessonSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(['lesson', 'quiz']).describe('A quiz has no body'),
  topicId: z.string().optional(),
  subject: z.string().optional(),
  placementRound: z
    .number()
    .int()
    .optional()
    .describe('Set on a placement quiz: 1 covers the subject broadly, 2 follows up on the answers'),
  purpose: z.enum(LESSON_PURPOSES).optional(),
  title: z.string(),
  openingQuestions: z.array(z.string()).describe('To think about before reading'),
  body: z.array(
    LessonBlockSchema.extend({
      type: z.enum([...LessonBlockSchema.shape.type.options, 'diagram']),
      text: z.string().describe('The caption, for a diagram'),
      png: z
        .string()
        .optional()
        .describe("A diagram's picture, in base64. Left out of lists of lessons"),
    })
  ),
  questions: z.array(LessonQuestionSchema),
  decision: z.string(),
  createdUtc: z.string(),
  emailed: z.boolean(),
  response: LessonResponseSchema.extend({
    submittedUtc: z.string(),
    feedback: LessonFeedbackSchema.optional(),
  }).optional(),
  draft: QuizDraftSchema.optional().describe('Answers saved but not yet submitted'),
  check: z
    .object({
      problems: z.array(z.string()).describe('What the check before sending could not clear'),
      sources: z.array(z.object({ title: z.string(), url: z.string() })),
      rewrittenFor: z.array(z.string()).optional(),
    })
    .optional(),
  comments: z.array(LessonCommentSchema).describe('Oldest first'),
});

export type Lesson = z.infer<typeof LessonSchema>;

export const TopicLinkSchema = z
  .object({ from: z.string(), to: z.string() })
  .describe('"to" builds on "from"');

export const TopicSchema = z.object({
  id: z.string(),
  name: z.string(),
  summary: z.string(),
  subject: z.string(),
  area: z.string().describe('The group it belongs to inside the subject'),
  status: z
    .enum(TOPIC_STATUSES)
    .describe(
      'Worked out from quiz answers: "ready" when right once with confidence, "solid" when right again at least a week later'
    ),
  open: z.boolean().describe('Can be taught: everything it builds on has been answered right once'),
  reviewDueUtc: z.string().optional().describe('When to ask about it again'),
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

export const UnitSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  subject: z.string(),
  outcome: z.string().describe('What the learner will be able to do'),
  task: z.string().describe('The real task the unit ends in'),
  topicIds: z.array(z.string()),
});

export const TopicMapSchema = z.object({
  topics: z.array(TopicSchema),
  links: z.array(TopicLinkSchema),
  units: z.array(UnitSchema).describe('The unfinished units, at most one for each subject'),
});

export type Topic = z.infer<typeof TopicSchema>;
export type TopicMap = z.infer<typeof TopicMapSchema>;

export const ErrorSchema = z.object({ error: z.string() });
