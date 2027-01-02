import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import type {
  AnswerResult,
  CommentKind,
  LessonAnswer,
  LessonBlock,
  LessonCheck,
  LessonCorrection,
  LessonFeedback,
  LessonPurpose,
  LessonQuestion,
  MapChange,
  QuizDraft,
  Subject,
} from '@core/types/lesson.js';

// Topics that lead to one real task. Each subject has at most one unfinished unit.
export const units = pgTable('units', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: text('user_id').notNull(),
  name: text('name').notNull(),
  subject: text('subject').notNull(),
  outcome: text('outcome').notNull(),
  task: text('task').notNull(),
  createdUtc: timestamp('created_utc', { mode: 'date', withTimezone: true }).notNull().defaultNow(),
  finishedUtc: timestamp('finished_utc', { mode: 'date', withTimezone: true }),
});

export const topics = pgTable(
  'topics',
  {
    userId: text('user_id').notNull(),
    id: text('id').notNull(),
    name: text('name').notNull(),
    summary: text('summary').notNull(),
    subject: text('subject').notNull(),
    // The group inside the subject
    area: text('area').notNull(),
    unitId: uuid('unit_id').references(() => units.id, { onDelete: 'set null' }),
    // Set when the learner asks for this topic, until a lesson or quiz on it is written
    lessonRequested: boolean('lesson_requested').notNull().default(false),
    quizRequested: boolean('quiz_requested').notNull().default(false),
    createdUtc: timestamp('created_utc', { mode: 'date', withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({ pk: primaryKey({ columns: [table.userId, table.id] }) })
);

// "to" builds on "from"
export const topicLinks = pgTable(
  'topic_links',
  {
    userId: text('user_id').notNull(),
    from: text('from_topic_id').notNull(),
    to: text('to_topic_id').notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.userId, table.from, table.to] }),
    fromFk: foreignKey({
      name: 'topic_links_from_fk',
      columns: [table.userId, table.from],
      foreignColumns: [topics.userId, topics.id],
    }).onDelete('cascade'),
    toFk: foreignKey({
      name: 'topic_links_to_fk',
      columns: [table.userId, table.to],
      foreignColumns: [topics.userId, topics.id],
    }).onDelete('cascade'),
  })
);

export const lessons = pgTable(
  'lessons',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id').notNull(),
    // A quiz has no body and is never emailed
    kind: text('kind').$type<'lesson' | 'quiz'>().notNull().default('lesson'),
    // Unset on lessons from before the topic map, or written over MCP
    topicId: text('topic_id'),
    // Unset on lessons written over MCP
    subject: text('subject'),
    // Set on a placement quiz: 1 covers the subject broadly, 2 follows up on the answers
    placementRound: integer('placement_round'),
    // Asked for by the learner, so it does not count towards the week's lessons
    extra: boolean('extra').notNull().default(false),
    // Unset on quizzes, and on lessons from before the weekly pattern
    purpose: text('purpose').$type<LessonPurpose>(),
    title: text('title').notNull(),
    openingQuestions: jsonb('opening_questions').$type<string[]>().notNull().default([]),
    body: jsonb('body').$type<LessonBlock[]>().notNull(),
    questions: jsonb('questions').$type<LessonQuestion[]>().notNull(),
    // Why this lesson was chosen, kept so the choice can be evaluated later
    decision: text('decision').notNull(),
    // Model and prompt version that wrote the lesson, unset when written over MCP
    writtenBy: text('written_by'),
    // What a second reader found before it was sent, unset on lessons nobody checked
    check: jsonb('check').$type<LessonCheck>(),
    mapChange: jsonb('map_change').$type<MapChange>(),
    // Answers saved before the quiz is submitted
    draft: jsonb('draft').$type<QuizDraft>(),
    createdUtc: timestamp('created_utc', { mode: 'date', withTimezone: true })
      .notNull()
      .defaultNow(),
    emailedUtc: timestamp('emailed_utc', { mode: 'date', withTimezone: true }),
  },
  (table) => ({
    userCreatedIdx: index('lessons_user_id_created_utc_idx').on(table.userId, table.createdUtc),
    topicFk: foreignKey({
      name: 'lessons_topic_fk',
      columns: [table.userId, table.topicId],
      foreignColumns: [topics.userId, topics.id],
    }),
  })
);

export const lessonResponses = pgTable('lesson_responses', {
  lessonId: uuid('lesson_id')
    .primaryKey()
    .references(() => lessons.id, { onDelete: 'cascade' }),
  answers: jsonb('answers').$type<LessonAnswer[]>().notNull(),
  level: text('level'),
  nextRequest: text('next_request'),
  submittedUtc: timestamp('submitted_utc', { mode: 'date', withTimezone: true })
    .notNull()
    .defaultNow(),
  feedback: jsonb('feedback').$type<LessonFeedback>(),
});

// What the learner says about a lesson, with or without answering its quiz
export const lessonComments = pgTable(
  'lesson_comments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    lessonId: uuid('lesson_id')
      .notNull()
      .references(() => lessons.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<CommentKind>().notNull(),
    // Unset when it is about the whole lesson
    blockIndex: integer('block_index'),
    text: text('text').notNull(),
    createdUtc: timestamp('created_utc', { mode: 'date', withTimezone: true })
      .notNull()
      .defaultNow(),
    // Unset until the tutor has answered
    reply: text('reply'),
    corrections: jsonb('corrections').$type<LessonCorrection[]>().notNull().default([]),
  },
  (table) => ({ lessonIdx: index('lesson_comments_lesson_id_idx').on(table.lessonId) })
);

// What each quiz answer showed about a topic. A topic's status is worked out from these.
export const topicEvidence = pgTable(
  'topic_evidence',
  {
    lessonId: uuid('lesson_id')
      .notNull()
      .references(() => lessons.id, { onDelete: 'cascade' }),
    questionId: text('question_id').notNull(),
    userId: text('user_id').notNull(),
    topicId: text('topic_id').notNull(),
    result: text('result').$type<AnswerResult>().notNull(),
    // 0 to 100
    confidence: integer('confidence').notNull(),
    note: text('note').notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.lessonId, table.questionId, table.topicId] }),
    topicFk: foreignKey({
      name: 'topic_evidence_topic_fk',
      columns: [table.userId, table.topicId],
      foreignColumns: [topics.userId, topics.id],
    }).onDelete('cascade'),
  })
);

export const learnerPreferences = pgTable('learner_preferences', {
  userId: text('user_id').primaryKey(),
  topics: text('topics').notNull(),
  avoid: text('avoid').notNull(),
  minutesPerLesson: integer('minutes_per_lesson').notNull(),
  // How lessons should be written, one note a line. Complaints about a lesson add to it
  writingNotes: text('writing_notes').notNull().default(''),
  // What the learner is taught, and how much of it
  subjects: jsonb('subjects').$type<Subject[]>().notNull().default([]),
  updatedUtc: timestamp('updated_utc', { mode: 'date', withTimezone: true }).notNull().defaultNow(),
});

// Subjects the learner wants placing in, until each quiz is written
export const placementRequests = pgTable(
  'placement_requests',
  {
    userId: text('user_id').notNull(),
    subject: text('subject').notNull(),
    round: integer('round').notNull().default(1),
  },
  (table) => ({ pk: primaryKey({ columns: [table.userId, table.subject] }) })
);

// At most one row: lessons run on the server's own Claude plan, so they have a single learner
export const lessonDelivery = pgTable(
  'lesson_delivery',
  {
    singleton: boolean('singleton').primaryKey().default(true),
    userId: text('user_id').notNull(),
    // Unset while daily lessons are stopped
    encryptedSendTo: text('encrypted_send_to'),
    // Set when the learner asks for an extra lesson, until one is written
    lessonRequested: boolean('lesson_requested').notNull().default(false),
  },
  (table) => ({ onlyOneRow: check('lesson_delivery_only_one_row', sql`${table.singleton}`) })
);
