import { z } from 'zod';
import { logger, flushLogs } from '@core/telemetry/logger.js';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number(),

  // Database
  DATABASE_HOST: z.string(),
  DATABASE_PORT: z.coerce.number(),
  DATABASE_USER: z.string(),
  DATABASE_DB: z.string(),
  DATABASE_PASSWORD: z.string(),
  DATABASE_MIGRATIONS_PATH: z.string(),

  // RabbitMQ
  RABBITMQ_HOST: z.string(),
  RABBITMQ_PORT: z.coerce.number(),
  RABBITMQ_USER: z.string(),
  RABBITMQ_PASSWORD: z.string(),

  // API Keys
  API_KEY: z.string(),
  MAILGUN_API_KEY: z.string(),
  OPENAI_API_KEY: z.string(),
  TFL_API_KEY: z.string(),
  TYPESAFE_API_KEY: z.string(),

  // OpenSky Network (OAuth2 client credentials)
  OPENSKY_CLIENT_ID: z.string(),
  OPENSKY_CLIENT_SECRET: z.string(),

  // FlightAware AeroAPI (optional — endpoints that need it respond 501 while unset)
  FLIGHTAWARE_API_KEY: z.string().optional(),

  // JWT
  JWT_SECRET: z.string().min(32).describe('Secret for signing JWTs (min 32 chars)'),

  // Cognito
  COGNITO_REGION: z.string().default('us-east-1'),
  COGNITO_USER_POOL_ID: z.string(),
  COGNITO_CLIENT_ID: z.string(),
  COGNITO_CLIENT_SECRET: z.string(),
  COGNITO_DOMAIN: z
    .string()
    .url()
    .describe('Cognito hosted UI domain, e.g. https://my-pool.auth.us-east-1.amazoncognito.com'),

  // Auth session / OAuth
  SESSION_SECRET: z
    .string()
    .min(32)
    .describe('Secret for encrypting session cookies (min 32 chars)'),
  BACKEND_URL: z.string().url(),

  // Encryption (must be exact lengths)
  ENCRYPTION_KEY: z.string().length(32),
  ENCRYPTION_IV: z.string().length(16),

  // DynamoDB (Mise)
  DYNAMODB_REGION: z.string().default('eu-west-2'),
  DYNAMODB_TABLE_NAME: z.string(),
  DYNAMODB_ACCESS_KEY_ID: z.string(),
  DYNAMODB_SECRET_ACCESS_KEY: z.string(),
  DYNAMODB_ENDPOINT: z.string().url().optional(),

  // S3 (Mise image storage)
  S3_REGION: z.string().default('eu-west-2'),
  S3_BUCKET_NAME: z.string(),
  S3_ACCESS_KEY_ID: z.string(),
  S3_SECRET_ACCESS_KEY: z.string(),
  S3_ENDPOINT: z.string().url().optional(),

  // LearningHarness (optional — lessons are stored but not emailed while unset)
  LEARNING_HARNESS_USER_ID: z.string().optional(),
  LEARNING_HARNESS_EMAIL: z.string().email().optional(),
  // Where quiz links point; the built-in quiz page is used while unset
  LEARNING_HARNESS_WEBSITE_URL: z.string().url().optional(),
  // From `claude setup-token`; lessons are not generated while unset
  CLAUDE_CODE_OAUTH_TOKEN: z.string().optional(),
  // Pinged after each successful run, so an expired token raises an alert
  LEARNING_HARNESS_HEALTHCHECK_URL: z.string().url().optional(),

  // Cron monitoring (optional — ping disabled when unset)
  RECOMMENDATIONS_CRON_HEALTHCHECK_URL: z.string().url().optional(),

  // OpenTelemetry (optional — telemetry is disabled when endpoint is unset)
  // These are read directly from process.env by the OTel SDK, not from config.
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().url().optional(),
  OTEL_EXPORTER_OTLP_HEADERS: z.string().optional(),
  OTEL_SERVICE_NAME: z.string().optional(),
});

export type Env = z.infer<typeof envSchema>;

export async function validateEnv() {
  const result = envSchema.safeParse(process.env);

  if (!result.success) {
    logger.error('Invalid environment variables:');
    logger.error(z.treeifyError(result.error));
    await flushLogs();
    process.exit(1);
  }

  const {
    DATABASE_USER,
    DATABASE_PASSWORD,
    DATABASE_HOST,
    DATABASE_PORT,
    RABBITMQ_USER,
    RABBITMQ_PASSWORD,
    RABBITMQ_HOST,
    RABBITMQ_PORT,
    ...conf
  } = result.data;

  return {
    ...conf,
    DATABASE_URL: `postgresql://${result.data.DATABASE_USER}:${result.data.DATABASE_PASSWORD}@${result.data.DATABASE_HOST}:${result.data.DATABASE_PORT}/${result.data.DATABASE_DB}`,
    RABBITMQ_URL: `amqp://${result.data.RABBITMQ_USER}:${result.data.RABBITMQ_PASSWORD}@${result.data.RABBITMQ_HOST}:${result.data.RABBITMQ_PORT}`,
  };
}
