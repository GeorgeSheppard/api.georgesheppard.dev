import { OpenAPIHono } from '@hono/zod-openapi';
import { createMcpTool } from '@core/mcp/sse.js';
import {
  createLesson,
  CreateLessonRequestSchema,
  CreateLessonResponseSchema,
} from './endpoints/create-lesson/create-lesson.js';
import {
  getLessonHistory,
  GetLessonHistoryRequestSchema,
  GetLessonHistoryResponseSchema,
} from './endpoints/get-lesson-history/get-lesson-history.js';
import {
  saveLessonFeedback,
  SaveLessonFeedbackRequestSchema,
  SaveLessonFeedbackResponseSchema,
} from './endpoints/save-lesson-feedback/save-lesson-feedback.js';
import { registerQuizRoutes } from './endpoints/quiz/quiz-definition.js';

export const tools = [
  createMcpTool(
    'create_lesson',
    'Store a lesson with its quiz, and email it to the learner',
    CreateLessonRequestSchema,
    createLesson,
    CreateLessonResponseSchema
  ),
  createMcpTool(
    'get_lesson_history',
    'Get recent lessons, newest first, with quiz answers, confidence and feedback',
    GetLessonHistoryRequestSchema,
    getLessonHistory,
    GetLessonHistoryResponseSchema
  ),
  createMcpTool(
    'save_lesson_feedback',
    'Save feedback on a submitted quiz, shown to the learner on the quiz page',
    SaveLessonFeedbackRequestSchema,
    saveLessonFeedback,
    SaveLessonFeedbackResponseSchema
  ),
];

export function registerRoutes(app: OpenAPIHono) {
  registerQuizRoutes(app);
}
