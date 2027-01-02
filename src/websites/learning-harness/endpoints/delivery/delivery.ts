import { z } from 'zod';
import { enqueueLessonJob } from '@core/queue/client.js';
import type { ContextWithUserId } from '@core/types/context.js';
import { findDelivery, startDelivery, stopDelivery } from '../../queries/delivery.js';

export const StartDeliverySchema = z.object({
  sendTo: z.string().trim().email().max(254).describe('Where to email lessons, e.g. an e-reader'),
});

export const DeliverySchema = z.object({
  status: z
    .enum(['on', 'off', 'taken'])
    .describe('"taken" when another account already receives the lessons from this server'),
  sendTo: z.string().optional(),
  lessonRequested: z.boolean().optional().describe('An extra lesson is being written'),
});

export type StartDelivery = z.infer<typeof StartDeliverySchema>;
export type Delivery = z.infer<typeof DeliverySchema>;

export async function getDelivery(c: ContextWithUserId): Promise<Delivery> {
  const delivery = await findDelivery(c.get('databaseClient').db);
  if (delivery && delivery.userId !== c.get('userId')) return { status: 'taken' };
  if (!delivery?.sendTo) return { status: 'off' };
  const { sendTo, lessonRequested } = delivery;
  return { status: 'on', sendTo, lessonRequested };
}

export async function turnOnDelivery(
  c: ContextWithUserId,
  { sendTo }: StartDelivery
): Promise<Delivery> {
  const started = await startDelivery(c.get('databaseClient').db, c.get('userId'), sendTo);
  if (!started) return { status: 'taken' };

  // Writes today's lesson now rather than tomorrow; skipped if there already is one
  enqueueLessonJob(c.get('queueClient'));
  return getDelivery(c);
}

export async function turnOffDelivery(c: ContextWithUserId): Promise<void> {
  await stopDelivery(c.get('databaseClient').db, c.get('userId'));
}
