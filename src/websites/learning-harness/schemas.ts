import { z } from 'zod';

export const CONFIDENCE_LEVELS = ['Guessing', 'Unsure', 'Fairly sure', 'Certain'] as const;
export const LESSON_LEVELS = ['Too easy', 'About right', 'Too hard'] as const;

export const LessonBlockSchema = z.object({
  type: z.enum(['p', 'h2', 'li']),
  text: z.string().min(1),
});

export const LessonQuestionSchema = z.object({
  id: z.string().regex(/^[a-z0-9]+$/),
  prompt: z.string().min(1),
  options: z.array(z.string().min(1)).min(2).optional(),
});

export const LessonAnswerSchema = z.object({
  questionId: z.string(),
  choice: z.string().optional(),
  text: z.string().max(5000),
  confidence: z.enum(CONFIDENCE_LEVELS),
  unclear: z.string().max(5000).optional(),
});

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

export const ErrorSchema = z.object({ error: z.string() });
