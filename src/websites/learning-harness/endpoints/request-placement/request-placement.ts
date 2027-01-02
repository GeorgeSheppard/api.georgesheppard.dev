import { z } from 'zod';
import { enqueueLessonJob } from '@core/queue/client.js';
import type { ContextWithUserId } from '@core/types/context.js';
import { requestPlacement as storeRequest } from '../../queries/placement.js';
import { getPreferences } from '../preferences/preferences.js';

export const RequestPlacementSchema = z.object({ subject: z.string() });

/** Asks for a quiz that finds the learner's level in a subject. Returns false for an unknown one. */
export async function requestPlacement(c: ContextWithUserId, name: string): Promise<boolean> {
  const { subjects } = await getPreferences(c);
  const subject = subjects.find((known) => known.name === name);
  if (!subject) return false;

  if (!subject.quizRequested && !subject.openQuizId) {
    await storeRequest(c.get('databaseClient').db, c.get('userId'), [name]);
    enqueueLessonJob(c.get('queueClient'));
  }
  return true;
}
