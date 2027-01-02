import { index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type {
  LessonAnswer,
  LessonBlock,
  LessonFeedback,
  LessonQuestion,
} from '@core/types/lesson.js';

export const lessons = pgTable(
  'lessons',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id').notNull(),
    title: text('title').notNull(),
    body: jsonb('body').$type<LessonBlock[]>().notNull(),
    questions: jsonb('questions').$type<LessonQuestion[]>().notNull(),
    // Why this lesson was chosen, kept so the choice can be evaluated later
    decision: text('decision').notNull(),
    createdUtc: timestamp('created_utc', { mode: 'date', withTimezone: true })
      .notNull()
      .defaultNow(),
    emailedUtc: timestamp('emailed_utc', { mode: 'date', withTimezone: true }),
  },
  (table) => ({
    userCreatedIdx: index('lessons_user_id_created_utc_idx').on(table.userId, table.createdUtc),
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

export const learnerPreferences = pgTable('learner_preferences', {
  userId: text('user_id').primaryKey(),
  topics: text('topics').notNull(),
  avoid: text('avoid').notNull(),
  minutesPerLesson: integer('minutes_per_lesson').notNull(),
  updatedUtc: timestamp('updated_utc', { mode: 'date', withTimezone: true }).notNull().defaultNow(),
});

// Filled when the configured owner signs in, as background jobs have no session to read
export const lessonOwners = pgTable('lesson_owners', {
  encryptedEmail: text('encrypted_email').primaryKey(),
  userId: text('user_id').notNull(),
});
