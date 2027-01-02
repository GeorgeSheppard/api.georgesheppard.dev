import { z } from 'zod';
import { enqueueLessonJob } from '@core/queue/client.js';
import type { ContextWithUserId } from '@core/types/context.js';
import { findOpenPlacements, requestPlacement } from '../../queries/placement.js';
import { findPreferences, upsertPreferences } from '../../queries/preferences.js';
import { findSubjectsOnMap } from '../../queries/topics.js';
import { countLessonsPerWeek, listSubjects } from '../../utils/subjects.js';
import { DEFAULT_PREFERENCES, PreferencesSchema } from '../preferences/preferences.js';

// Two a day
const MAX_LESSONS_PER_WEEK = 14;

const SubjectSchema = z.object({
  name: z.string().trim().min(1).max(40),
  lessonsPerWeek: z
    .number()
    .int()
    .min(0)
    .max(7)
    .describe('All its lessons, including reviews. 0 pauses it'),
});

export const UpdateSubjectsSchema = z.object({
  subjects: z
    .array(SubjectSchema)
    .max(20)
    .refine((subjects) => new Set(subjects.map(({ name }) => name)).size === subjects.length, {
      message: 'Subject names must be unique',
    })
    .refine((subjects) => countLessonsPerWeek(subjects) <= MAX_LESSONS_PER_WEEK, {
      message: `At most ${MAX_LESSONS_PER_WEEK} lessons a week in all`,
    }),
});

export const SubjectsSchema = z.object({
  subjects: z.array(
    SubjectSchema.extend({
      onMap: z.boolean().describe('Has topics, so it can be paused but not removed'),
      quizRequested: z.boolean().describe('A placement quiz is being written'),
      openQuizId: z.string().uuid().optional().describe('A placement quiz to answer'),
    })
  ),
});

export type UpdateSubjects = z.infer<typeof UpdateSubjectsSchema>;
export type Subjects = z.infer<typeof SubjectsSchema>;

export async function getSubjects(c: ContextWithUserId): Promise<Subjects> {
  const { db } = c.get('databaseClient');
  const userId = c.get('userId');
  const [stored, onMap, placements] = await Promise.all([
    findPreferences(db, userId),
    findSubjectsOnMap(db, userId),
    findOpenPlacements(db, userId),
  ]);
  return {
    subjects: listSubjects(stored?.subjects ?? [], onMap).map((subject) => {
      const open = placements.filter((placement) => placement.subject === subject.name);
      return {
        ...subject,
        onMap: onMap.includes(subject.name),
        quizRequested: open.some(({ quiz }) => !quiz),
        openQuizId: open.find(({ quiz }) => quiz)?.quiz?.id,
      };
    }),
  };
}

export async function updateSubjects(
  c: ContextWithUserId,
  { subjects }: UpdateSubjects
): Promise<Subjects> {
  const { db } = c.get('databaseClient');
  const userId = c.get('userId');
  const { subjects: known } = await getSubjects(c);
  const added = subjects
    .map(({ name }) => name)
    .filter((name) => !known.some((subject) => subject.name === name));

  const stored = await findPreferences(db, userId);
  const preferences = stored ? PreferencesSchema.parse(stored) : DEFAULT_PREFERENCES;
  await upsertPreferences(db, userId, { ...preferences, subjects });
  if (added.length) {
    await requestPlacement(db, userId, added);
    enqueueLessonJob(c.get('queueClient'));
  }
  return getSubjects(c);
}
