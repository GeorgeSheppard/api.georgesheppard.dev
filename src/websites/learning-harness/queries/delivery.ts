import { eq } from 'drizzle-orm';
import type { DatabaseClient } from '@core/database/client.js';
import { lessonDelivery } from '@core/database/schema/index.js';
import { encryption } from '@core/utils/encryption.js';

type Db = DatabaseClient['db'];

export interface Delivery {
  userId: string;
  sendTo: string | null;
  lessonRequested: boolean;
}

export async function findDelivery(db: Db): Promise<Delivery | null> {
  const [row] = await db.select().from(lessonDelivery);
  if (!row) return null;
  const { encryptedSendTo, userId, lessonRequested } = row;
  return {
    userId,
    lessonRequested,
    sendTo: encryptedSendTo && encryption.decrypt(encryptedSendTo),
  };
}

/** The first user to start delivery keeps it. Returns false for anyone else. */
export async function startDelivery(db: Db, userId: string, sendTo: string): Promise<boolean> {
  const encryptedSendTo = encryption.encrypt(sendTo);
  const rows = await db
    .insert(lessonDelivery)
    .values({ userId, encryptedSendTo })
    .onConflictDoUpdate({
      target: lessonDelivery.singleton,
      set: { encryptedSendTo },
      setWhere: eq(lessonDelivery.userId, userId),
    })
    .returning();
  return rows.length > 0;
}

export async function stopDelivery(db: Db, userId: string): Promise<void> {
  await db
    .update(lessonDelivery)
    .set({ encryptedSendTo: null, lessonRequested: false })
    .where(eq(lessonDelivery.userId, userId));
}

export async function setExtraLessonRequested(
  db: Db,
  userId: string,
  lessonRequested: boolean
): Promise<void> {
  await db.update(lessonDelivery).set({ lessonRequested }).where(eq(lessonDelivery.userId, userId));
}
