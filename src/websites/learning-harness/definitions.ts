import { createRoute } from '@hono/zod-openapi';
import { z } from 'zod';
import { jwtAuthMiddleware } from '@core/middleware/jwt-auth.js';
import { GetLessonHistoryResponseSchema } from './endpoints/get-lesson-history/get-lesson-history.js';
import { DeliverySchema, StartDeliverySchema } from './endpoints/delivery/delivery.js';
import { AddCommentSchema } from './endpoints/add-comment/add-comment.js';
import { UpdateTopicSchema } from './endpoints/update-topic/update-topic.js';
import { PreferencesSchema } from './endpoints/preferences/preferences.js';
import { SubjectsSchema, UpdateSubjectsSchema } from './endpoints/subjects/subjects.js';
import { RequestPlacementSchema } from './endpoints/request-placement/request-placement.js';
import {
  ErrorSchema,
  LessonResponseSchema,
  LessonSchema,
  QuizDraftSchema,
  TopicMapSchema,
} from './schemas.js';

const json = <T extends z.ZodType>(schema: T, description: string) => ({
  content: { 'application/json': { schema } },
  description,
});

const shared = {
  tags: ['learning-harness'],
  security: [{ bearerAuth: [] }],
  middleware: [jwtAuthMiddleware],
};

const unauthorized = { 401: json(ErrorSchema, 'Unauthorized') };
const lessonParams = z.object({ id: z.string().uuid() });

export const listLessonsRoute = createRoute({
  ...shared,
  method: 'get',
  path: '/learning-harness/lessons',
  request: {
    query: z.object({ limit: z.coerce.number().int().min(1).max(100).default(30) }),
  },
  responses: {
    200: json(GetLessonHistoryResponseSchema, 'Lessons, newest first'),
    ...unauthorized,
  },
});

export const requestLessonRoute = createRoute({
  ...shared,
  method: 'post',
  path: '/learning-harness/lessons',
  responses: {
    202: { description: 'An extra lesson is being written' },
    409: json(ErrorSchema, 'Daily lessons are off, or the latest quiz is not answered'),
    ...unauthorized,
  },
});

export const getLessonRoute = createRoute({
  ...shared,
  method: 'get',
  path: '/learning-harness/lessons/{id}',
  request: { params: lessonParams },
  responses: {
    200: json(LessonSchema, 'The lesson, with the quiz response when submitted'),
    404: json(ErrorSchema, 'Lesson not found'),
    ...unauthorized,
  },
});

export const submitResponseRoute = createRoute({
  ...shared,
  method: 'post',
  path: '/learning-harness/lessons/{id}/response',
  request: {
    params: lessonParams,
    body: { content: { 'application/json': { schema: LessonResponseSchema } }, required: true },
  },
  responses: {
    204: { description: 'Quiz submitted' },
    400: json(ErrorSchema, 'Answers do not match the questions'),
    404: json(ErrorSchema, 'Lesson not found'),
    409: json(ErrorSchema, 'Quiz already submitted'),
    ...unauthorized,
  },
});

export const saveDraftRoute = createRoute({
  ...shared,
  method: 'put',
  path: '/learning-harness/lessons/{id}/draft',
  request: {
    params: lessonParams,
    body: { content: { 'application/json': { schema: QuizDraftSchema } }, required: true },
  },
  responses: {
    204: { description: 'Answers saved, to finish later on any device' },
    404: json(ErrorSchema, 'Lesson not found'),
    409: json(ErrorSchema, 'Quiz already submitted'),
    ...unauthorized,
  },
});

export const addCommentRoute = createRoute({
  ...shared,
  method: 'post',
  path: '/learning-harness/lessons/{id}/comments',
  request: {
    params: lessonParams,
    body: { content: { 'application/json': { schema: AddCommentSchema } }, required: true },
  },
  responses: {
    201: json(LessonSchema, 'The lesson with the comment. A reply is being written'),
    400: json(ErrorSchema, 'Nothing to reply to, or no such part of the lesson'),
    404: json(ErrorSchema, 'Lesson not found'),
    ...unauthorized,
  },
});

export const requestPlacementRoute = createRoute({
  ...shared,
  method: 'post',
  path: '/learning-harness/placement-quizzes',
  request: {
    body: { content: { 'application/json': { schema: RequestPlacementSchema } }, required: true },
  },
  responses: {
    202: { description: 'A quiz that finds the level in the subject is being written' },
    404: json(ErrorSchema, 'Subject not found'),
    ...unauthorized,
  },
});

export const getPreferencesRoute = createRoute({
  ...shared,
  method: 'get',
  path: '/learning-harness/preferences',
  responses: { 200: json(PreferencesSchema, 'Lesson preferences'), ...unauthorized },
});

export const updatePreferencesRoute = createRoute({
  ...shared,
  method: 'put',
  path: '/learning-harness/preferences',
  request: {
    body: { content: { 'application/json': { schema: PreferencesSchema } }, required: true },
  },
  responses: { 200: json(PreferencesSchema, 'Updated preferences'), ...unauthorized },
});

export const getSubjectsRoute = createRoute({
  ...shared,
  method: 'get',
  path: '/learning-harness/subjects',
  responses: { 200: json(SubjectsSchema, 'What the learner is taught'), ...unauthorized },
});

export const updateSubjectsRoute = createRoute({
  ...shared,
  method: 'put',
  path: '/learning-harness/subjects',
  request: {
    body: { content: { 'application/json': { schema: UpdateSubjectsSchema } }, required: true },
  },
  responses: {
    200: json(SubjectsSchema, 'The updated subjects. New ones get a placement quiz'),
    ...unauthorized,
  },
});

export const getDeliveryRoute = createRoute({
  ...shared,
  method: 'get',
  path: '/learning-harness/delivery',
  responses: { 200: json(DeliverySchema, 'Whether daily lessons are on'), ...unauthorized },
});

export const turnOnDeliveryRoute = createRoute({
  ...shared,
  method: 'put',
  path: '/learning-harness/delivery',
  request: {
    body: { content: { 'application/json': { schema: StartDeliverySchema } }, required: true },
  },
  responses: {
    200: json(DeliverySchema, 'Daily lessons are on'),
    409: json(ErrorSchema, 'Another account already receives the lessons'),
    ...unauthorized,
  },
});

export const turnOffDeliveryRoute = createRoute({
  ...shared,
  method: 'delete',
  path: '/learning-harness/delivery',
  responses: { 204: { description: 'Daily lessons are off' }, ...unauthorized },
});

export const getTopicMapRoute = createRoute({
  ...shared,
  method: 'get',
  path: '/learning-harness/map',
  responses: {
    200: json(TopicMapSchema, 'The topic map, empty until the first lesson is written'),
    ...unauthorized,
  },
});

export const updateTopicRoute = createRoute({
  ...shared,
  method: 'patch',
  path: '/learning-harness/map/topics/{id}',
  request: {
    params: z.object({ id: z.string() }),
    body: { content: { 'application/json': { schema: UpdateTopicSchema } }, required: true },
  },
  responses: {
    200: json(TopicMapSchema, 'The updated topic map'),
    404: json(ErrorSchema, 'Topic not found'),
    ...unauthorized,
  },
});
