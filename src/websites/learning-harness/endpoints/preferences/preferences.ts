import { z } from 'zod';
import type { ContextWithUserId } from '@core/types/context.js';
import { findPreferences, upsertPreferences } from '../../queries/preferences.js';

export const PreferencesSchema = z.object({
  topics: z.string().max(5000).describe('Why they are learning, and what lessons should be like'),
  avoid: z.string().max(5000).describe('What the learner does not want'),
  minutesPerLesson: z.number().int().min(5).max(60).describe('Reading and quiz time together'),
  writingNotes: z
    .string()
    .max(5000)
    .describe(
      'How lessons should be written, one note a line. Complaints about a lesson add to it'
    ),
});

export type Preferences = z.infer<typeof PreferencesSchema>;

const DEFAULT_PREFERENCES: Preferences = {
  topics: '',
  avoid: '',
  minutesPerLesson: 10,
  writingNotes: '',
};

export const toPreferences = (stored: Awaited<ReturnType<typeof findPreferences>>): Preferences =>
  stored ? PreferencesSchema.parse(stored) : DEFAULT_PREFERENCES;

export async function getPreferences(c: ContextWithUserId): Promise<Preferences> {
  return toPreferences(await findPreferences(c.get('databaseClient').db, c.get('userId')));
}

export async function updatePreferences(
  c: ContextWithUserId,
  preferences: Preferences
): Promise<Preferences> {
  await upsertPreferences(c.get('databaseClient').db, c.get('userId'), preferences);
  return preferences;
}
