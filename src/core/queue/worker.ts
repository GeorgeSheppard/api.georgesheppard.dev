import '@core/telemetry/init.js';
import amqp from 'amqplib';
import { createQueueClient, enqueueLessonJob } from './client.js';
import { createDatabaseClient } from '@core/database/client.js';
import { processRecommendationJob } from '@websites/shelfie/workers/recommendation-worker.js';
import { processLessonJob } from '@websites/learning-harness/workers/lesson-worker.js';
import { scheduleLessons } from '@websites/learning-harness/utils/schedule.js';
import { ClaudeCodeClient } from '@core/utils/claude-code-client.js';
import { config } from '@config/index.js';
import { MailgunClient } from '@core/utils/mailgun.js';
import { OpenAIRecommender } from '@core/utils/openai-recommender.js';
import { logger } from '@core/telemetry/logger.js';

const MAX_RETRIES = 2;

function requeueOrDrop(
  channel: amqp.Channel,
  queue: string,
  msg: amqp.ConsumeMessage,
  label: string
) {
  const retryCount = (msg.properties.headers?.['x-retry-count'] as number) ?? 0;
  if (retryCount < MAX_RETRIES) {
    channel.sendToQueue(queue, msg.content, {
      persistent: true,
      headers: { 'x-retry-count': retryCount + 1 },
    });
  } else {
    logger.error(`${label} exceeded max retries, dropping message`);
  }
}

async function main() {
  logger.info('Starting RabbitMQ workers...');

  const queueClient = await createQueueClient(config.RABBITMQ_URL);
  const databaseClient = await createDatabaseClient(config.DATABASE_URL);
  const emailClient = new MailgunClient();
  const recommender = new OpenAIRecommender();
  const claudeCode = new ClaudeCodeClient(config.CLAUDE_CODE_OAUTH_TOKEN);
  const { channel, recommendationQueue, lessonQueue } = queueClient;

  // Set prefetch to 1 to ensure fair distribution
  await channel.prefetch(1);

  // Set up recommendation consumer
  await channel.consume(recommendationQueue, async (msg) => {
    if (!msg) return;
    channel.ack(msg);

    try {
      const job = JSON.parse(msg.content.toString());
      logger.info(`Processing recommendation job:`, job);
      await processRecommendationJob(job, databaseClient, emailClient, recommender);
      logger.info(`Recommendation job completed`);
    } catch (err) {
      logger.error(`Recommendation job failed:`, err);
      requeueOrDrop(channel, recommendationQueue, msg, 'Recommendation job');
    }
  });

  logger.info('Recommendation worker started');

  await channel.consume(lessonQueue, async (msg) => {
    if (!msg) return;

    try {
      const outcome = await processLessonJob(databaseClient, emailClient, claudeCode);
      logger.info(`Lesson job finished: ${outcome}`);
    } catch (err) {
      logger.error(`Lesson job failed:`, err);
      requeueOrDrop(channel, lessonQueue, msg, 'Lesson job');
    } finally {
      // Acknowledged last so lessons run one at a time and a restart resumes the job
      channel.ack(msg);
    }
  });

  const stopSchedulingLessons = scheduleLessons(() => enqueueLessonJob(queueClient));

  logger.info('Lesson worker started');

  // Graceful shutdown
  const shutdown = async (signal: string) => {
    logger.info(`${signal} received. Shutting down workers...`);

    stopSchedulingLessons();

    try {
      await Promise.all([queueClient.close(), databaseClient.close()]);
      logger.info('Workers closed');
      process.exit(0);
    } catch (err) {
      logger.error('Error during shutdown:', err);
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  logger.error('Worker startup failed:', err);
  process.exit(1);
});
