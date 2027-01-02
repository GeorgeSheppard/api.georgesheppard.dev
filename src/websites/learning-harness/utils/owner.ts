import { eq } from 'drizzle-orm';
import type { Context } from 'hono';
import { config } from '@config/index.js';
import type { DatabaseClient } from '@core/database/client.js';
import { lessonOwners } from '@core/database/schema/index.js';
import { logger } from '@core/telemetry/logger.js';
import type { CognitoIdTokenPayload } from '@core/utils/cognito-jwt.js';
import { encryption } from '@core/utils/encryption.js';

const normalise = (email: string) => email.trim().toLowerCase();

function encryptedOwnerEmail(): string | null {
  const email = config.LEARNING_HARNESS_OWNER_EMAIL;
  return email ? encryption.encrypt(normalise(email)) : null;
}

export async function findOwnerId(db: DatabaseClient['db']): Promise<string | null> {
  const encryptedEmail = encryptedOwnerEmail();
  if (!encryptedEmail) return null;
  const [owner] = await db
    .select()
    .from(lessonOwners)
    .where(eq(lessonOwners.encryptedEmail, encryptedEmail));
  return owner?.userId ?? null;
}

export async function recordLessonOwner(
  c: Context,
  { sub, email, email_verified }: CognitoIdTokenPayload
): Promise<void> {
  const encryptedEmail = encryptedOwnerEmail();
  if (!encryptedEmail || !email || encryption.encrypt(normalise(email)) !== encryptedEmail) return;

  // Otherwise anyone could take over by signing up with the owner's address
  if (email_verified !== true && email_verified !== 'true') {
    logger.warn('The LearningHarness owner email signed in, but Cognito has not verified it');
    return;
  }

  try {
    await c
      .get('databaseClient')
      .db.insert(lessonOwners)
      .values({ encryptedEmail, userId: sub })
      .onConflictDoNothing();
  } catch (error) {
    // Every website signs in through here, so this must not block sign-in
    logger.error('Failed to record the LearningHarness owner:', error);
  }
}
