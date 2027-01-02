import amqp from 'amqplib';
import { metrics, ObservableResult } from '@opentelemetry/api';
import { logger } from '@core/telemetry/logger.js';

const meter = metrics.getMeter('queue-client');
const queueDepthGauge = meter.createObservableGauge('rabbitmq.queue.messages', {
  description: 'Number of messages waiting in a RabbitMQ queue',
});

export interface RecommendationJob {
  userId: string;
  recommendationId: string;
}

export interface QueueClient {
  channel: amqp.Channel;
  connection: amqp.ChannelModel;
  recommendationQueue: string;
  lessonQueue: string;
  close(): Promise<void>;
}

/**
 * Queue a recommendation generation job. Throws if the channel rejects the message, so
 * callers can decide how to surface that (e.g. a 500 response).
 */
export function enqueueRecommendationJob(queueClient: QueueClient, job: RecommendationJob): void {
  queueClient.channel.sendToQueue(
    queueClient.recommendationQueue,
    Buffer.from(JSON.stringify(job)),
    {
      persistent: true,
    }
  );
}

export function enqueueLessonJob({ channel, lessonQueue }: QueueClient): void {
  channel.sendToQueue(lessonQueue, Buffer.from('{}'), { persistent: true });
}

export async function createQueueClient(url: string): Promise<QueueClient> {
  const connection = await amqp.connect(url);
  const channel = await connection.createChannel();

  // Declare queues
  const recommendationQueue = 'recommendations';
  const lessonQueue = 'lessons';

  await channel.assertQueue(recommendationQueue, { durable: true });
  await channel.assertQueue(lessonQueue, { durable: true });

  const callback = async (observableResult: ObservableResult) => {
    for (const queue of [recommendationQueue, lessonQueue]) {
      try {
        const { messageCount } = await channel.checkQueue(queue);
        observableResult.observe(messageCount, { queue });
      } catch (error) {
        logger.error(`Failed to check queue depth for ${queue}:`, error);
      }
    }
  };
  queueDepthGauge.addCallback(callback);

  return {
    channel,
    connection,
    recommendationQueue,
    lessonQueue,
    close: async () => {
      queueDepthGauge.removeCallback(callback);
      await channel.close();
      await connection.close();
    },
  };
}
