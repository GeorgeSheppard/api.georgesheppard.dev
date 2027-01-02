import { eq, sql } from 'drizzle-orm';
import type { DatabaseClient } from '@core/database/client.js';
import { learnerPreferences } from '@core/database/schema/index.js';

type Db = DatabaseClient['db'];
type PreferencesRow = typeof learnerPreferences.$inferSelect;

export async function findPreferences(db: Db, userId: string): Promise<PreferencesRow | null> {
  const [row] = await db
    .select()
    .from(learnerPreferences)
    .where(eq(learnerPreferences.userId, userId));
  return row ?? null;
}

export async function addWritingNotes(db: Db, userId: string, notes: string[]): Promise<void> {
  if (!notes.length) return;
  const added = notes.map((note) => note.replace(/\s+/g, ' ').trim()).join('\n');
  const { writingNotes } = learnerPreferences;
  await db
    .insert(learnerPreferences)
    .values({ userId, topics: '', avoid: '', minutesPerLesson: 10, writingNotes: added })
    .onConflictDoUpdate({
      target: learnerPreferences.userId,
      // Keeps the newest notes when they outgrow what Preferences accepts
      set: { writingNotes: sql`right(ltrim(${writingNotes} || E'\n' || ${added}, E'\n'), 5000)` },
    });
}

export async function upsertPreferences(
  db: Db,
  userId: string,
  preferences: Omit<typeof learnerPreferences.$inferInsert, 'userId' | 'updatedUtc'>
): Promise<void> {
  await db
    .insert(learnerPreferences)
    .values({ userId, ...preferences })
    .onConflictDoUpdate({
      target: learnerPreferences.userId,
      set: { ...preferences, updatedUtc: new Date() },
    });
}
