import { z } from 'zod';
import { enqueueLessonJob } from '@core/queue/client.js';
import type { ContextWithUserId } from '@core/types/context.js';
import { findOpenPlacements, requestPlacement } from '../../queries/placement.js';
import { findPreferences, upsertPreferences } from '../../queries/preferences.js';
import { findAreas } from '../../queries/topics.js';
import { FREQUENCIES } from '../../schemas.js';
import { listSubjects } from '../../utils/subjects.js';

const SubjectSchema = z.object({
  name: z.string().trim().min(1).max(40),
  frequency: z
    .enum(FREQUENCIES)
    .describe('Its share of new topics. Learned topics are still reviewed while it is paused'),
  background: z
    .string()
    .max(2000)
    .optional()
    .describe('What the learner already knows of it, in their words'),
});

const SubjectsSchema = z
  .array(SubjectSchema)
  .max(20)
  .refine((subjects) => new Set(subjects.map(({ name }) => name)).size === subjects.length, {
    message: 'Subject names must be unique',
  });

export const PreferencesSchema = z.object({
  topics: z.string().max(5000).describe('What the learner wants lessons about, in their words'),
  avoid: z.string().max(5000).describe('What the learner does not want'),
  minutesPerLesson: z.number().int().min(5).max(60).describe('Reading and quiz time together'),
  subjects: z
    .array(
      SubjectSchema.extend({
        onMap: z.boolean().optional().describe('Has topics, so it can be paused but not removed'),
        quizRequested: z.boolean().optional().describe('A placement quiz is being written'),
        openQuizId: z.string().uuid().optional().describe('A placement quiz to answer'),
      })
    )
    .describe('The areas of the topic map, and any the learner has added'),
});

export const UpdatePreferencesSchema = PreferencesSchema.extend({
  subjects: SubjectsSchema.optional().describe('Left as they are when missing'),
});

export type UpdatePreferences = z.infer<typeof UpdatePreferencesSchema>;
export type Preferences = z.infer<typeof PreferencesSchema>;

export const DEFAULT_PREFERENCES: Preferences = {
  topics: '',
  avoid: '',
  minutesPerLesson: 10,
  subjects: [],
};

export async function getPreferences(c: ContextWithUserId): Promise<Preferences> {
  const { db } = c.get('databaseClient');
  const userId = c.get('userId');
  const [stored, areas, placements] = await Promise.all([
    findPreferences(db, userId),
    findAreas(db, userId),
    findOpenPlacements(db, userId),
  ]);
  const preferences = stored ? PreferencesSchema.parse(stored) : DEFAULT_PREFERENCES;
  return {
    ...preferences,
    subjects: listSubjects(preferences.subjects, areas).map((subject) => {
      const open = placements.filter((placement) => placement.subject === subject.name);
      return {
        ...subject,
        onMap: areas.includes(subject.name),
        quizRequested: open.some(({ quiz }) => !quiz),
        openQuizId: open.find(({ quiz }) => quiz)?.quiz?.id,
      };
    }),
  };
}

export async function updatePreferences(
  c: ContextWithUserId,
  preferences: UpdatePreferences
): Promise<Preferences> {
  const { db } = c.get('databaseClient');
  const userId = c.get('userId');
  const { subjects: known } = await getPreferences(c);
  const added = (preferences.subjects ?? [])
    .map(({ name }) => name)
    .filter((name) => !known.some((subject) => subject.name === name));

  await upsertPreferences(db, userId, preferences);
  if (added.length) {
    await requestPlacement(db, userId, added);
    enqueueLessonJob(c.get('queueClient'));
  }
  return getPreferences(c);
}
