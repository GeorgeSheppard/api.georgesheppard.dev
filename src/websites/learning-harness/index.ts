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
import { getTopicMap } from './endpoints/get-topic-map/get-topic-map.js';
import { updateTopic } from './endpoints/update-topic/update-topic.js';
import { TopicMapSchema } from './schemas.js';
import { addComment } from './endpoints/add-comment/add-comment.js';
import { getLesson } from './endpoints/get-lesson/get-lesson.js';
import { requestLesson } from './endpoints/request-lesson/request-lesson.js';
import { requestPlacement } from './endpoints/request-placement/request-placement.js';
import { saveDraft } from './endpoints/save-draft/save-draft.js';
import { submitResponse } from './endpoints/submit-response/submit-response.js';
import {
  getPreferences,
  PreferencesSchema,
  updatePreferences,
} from './endpoints/preferences/preferences.js';
import { getSubjects, SubjectsSchema, updateSubjects } from './endpoints/subjects/subjects.js';
import { getDelivery, turnOffDelivery, turnOnDelivery } from './endpoints/delivery/delivery.js';
import {
  addCommentRoute,
  getDeliveryRoute,
  getLessonRoute,
  getPreferencesRoute,
  getSubjectsRoute,
  getTopicMapRoute,
  listLessonsRoute,
  requestLessonRoute,
  requestPlacementRoute,
  saveDraftRoute,
  submitResponseRoute,
  turnOffDeliveryRoute,
  turnOnDeliveryRoute,
  updatePreferencesRoute,
  updateSubjectsRoute,
  updateTopicRoute,
} from './definitions.js';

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
    'Get why the learner is learning, what to avoid, and how long a lesson should take',
    z.object({}),
    getPreferences,
    PreferencesSchema
  ),
  createMcpTool(
    'get_subjects',
    'Get what the learner is taught, and how many lessons a week each subject gets',
    z.object({}),
    getSubjects,
    SubjectsSchema
  ),
  createMcpTool(
    'get_topic_map',
    'Get the topics the learner has covered and what is ahead, with the quiz evidence for each',
    z.object({}),
    getTopicMap,
    TopicMapSchema
  ),
];

export function registerRoutes(app: OpenAPIHono) {
  app.openapi(listLessonsRoute, async (c) =>
    c.json(await getLessonHistory(c as ContextWithUserId, c.req.valid('query')), 200)
  );

  app.openapi(requestLessonRoute, async (c) => {
    const error = await requestLesson(c as ContextWithUserId);
    return error ? c.json({ error }, 409) : c.body(null, 202);
  });

  app.openapi(getLessonRoute, async (c) => {
    const lesson = await getLesson(c as ContextWithUserId, c.req.valid('param').id);
    return lesson ? c.json(lesson, 200) : c.json({ error: 'Lesson not found' }, 404);
  });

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

  app.openapi(saveDraftRoute, async (c) => {
    const { id } = c.req.valid('param');
    const result = await saveDraft(c as ContextWithUserId, id, c.req.valid('json'));
    switch (result.status) {
      case 204:
        return c.body(null, 204);
      case 404:
        return c.json(result.body, 404);
      case 409:
        return c.json(result.body, 409);
    }
  });

  app.openapi(addCommentRoute, async (c) => {
    const { id } = c.req.valid('param');
    const result = await addComment(c as ContextWithUserId, id, c.req.valid('json'));
    switch (result.status) {
      case 201:
        return c.json(result.body, 201);
      case 400:
        return c.json(result.body, 400);
      case 404:
        return c.json(result.body, 404);
    }
  });

  app.openapi(requestPlacementRoute, async (c) => {
    const requested = await requestPlacement(c as ContextWithUserId, c.req.valid('json').subject);
    return requested ? c.body(null, 202) : c.json({ error: 'Subject not found' }, 404);
  });

  app.openapi(getPreferencesRoute, async (c) =>
    c.json(await getPreferences(c as ContextWithUserId), 200)
  );

  app.openapi(updatePreferencesRoute, async (c) =>
    c.json(await updatePreferences(c as ContextWithUserId, c.req.valid('json')), 200)
  );

  app.openapi(getSubjectsRoute, async (c) =>
    c.json(await getSubjects(c as ContextWithUserId), 200)
  );

  app.openapi(updateSubjectsRoute, async (c) =>
    c.json(await updateSubjects(c as ContextWithUserId, c.req.valid('json')), 200)
  );

  app.openapi(getTopicMapRoute, async (c) =>
    c.json(await getTopicMap(c as ContextWithUserId), 200)
  );

  app.openapi(updateTopicRoute, async (c) => {
    const { id } = c.req.valid('param');
    const map = await updateTopic(c as ContextWithUserId, id, c.req.valid('json'));
    return map ? c.json(map, 200) : c.json({ error: 'Topic not found' }, 404);
  });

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
