import { eq } from 'drizzle-orm';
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
