import { OpenAPIHono } from '@hono/zod-openapi';
import { z } from 'zod';
import { createMcpTool } from '@core/mcp/sse.js';
import type { ContextWithUserId } from '@core/types/context.js';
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
import { getLesson } from './endpoints/get-lesson/get-lesson.js';
import { submitResponse } from './endpoints/submit-response/submit-response.js';
import {
  getPreferences,
  PreferencesSchema,
  updatePreferences,
} from './endpoints/preferences/preferences.js';
import { getDelivery, turnOffDelivery, turnOnDelivery } from './endpoints/delivery/delivery.js';
import {
  getDeliveryRoute,
  getLessonRoute,
  getPreferencesRoute,
  getQuizQrCodeRoute,
  listLessonsRoute,
  submitResponseRoute,
  turnOffDeliveryRoute,
  turnOnDeliveryRoute,
  updatePreferencesRoute,
} from './definitions.js';
import { quizQrCode } from './utils/quiz-links.js';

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
    'Save feedback on a submitted quiz, shown to the learner on the website',
    SaveLessonFeedbackRequestSchema,
    saveLessonFeedback,
    SaveLessonFeedbackResponseSchema
  ),
  createMcpTool(
    'get_lesson_preferences',
    'Get what the learner wants lessons about, what to avoid, and how long a lesson should take',
    z.object({}),
    getPreferences,
    PreferencesSchema
  ),
];

export function registerRoutes(app: OpenAPIHono) {
  app.openapi(listLessonsRoute, async (c) =>
    c.json(await getLessonHistory(c as ContextWithUserId, c.req.valid('query')), 200)
  );

  app.openapi(getLessonRoute, async (c) => {
    const lesson = await getLesson(c as ContextWithUserId, c.req.valid('param').id);
    return lesson ? c.json(lesson, 200) : c.json({ error: 'Lesson not found' }, 404);
  });

  app.openapi(getQuizQrCodeRoute, async (c) =>
    c.body(new Uint8Array(await quizQrCode(c.req.valid('param').id)), 200, {
      'Content-Type': 'image/png',
      'Cache-Control': 'public, max-age=31536000, immutable',
    })
  );

  app.openapi(submitResponseRoute, async (c) => {
    const { id } = c.req.valid('param');
    const result = await submitResponse(c as ContextWithUserId, id, c.req.valid('json'));
    switch (result.status) {
      case 204:
        return c.body(null, 204);
      case 400:
        return c.json(result.body, 400);
      case 404:
        return c.json(result.body, 404);
      case 409:
        return c.json(result.body, 409);
    }
  });

  app.openapi(getPreferencesRoute, async (c) =>
    c.json(await getPreferences(c as ContextWithUserId), 200)
  );

  app.openapi(updatePreferencesRoute, async (c) =>
    c.json(await updatePreferences(c as ContextWithUserId, c.req.valid('json')), 200)
  );

  app.openapi(getDeliveryRoute, async (c) =>
    c.json(await getDelivery(c as ContextWithUserId), 200)
  );

  app.openapi(turnOnDeliveryRoute, async (c) => {
    const delivery = await turnOnDelivery(c as ContextWithUserId, c.req.valid('json'));
    return delivery.status === 'on'
      ? c.json(delivery, 200)
      : c.json({ error: 'Another account already receives the lessons from this server' }, 409);
  });

  app.openapi(turnOffDeliveryRoute, async (c) => {
    await turnOffDelivery(c as ContextWithUserId);
    return c.body(null, 204);
  });
}
