import { vi } from 'vitest';
import { EmailClient, SendEmailOptions, SendHtmlEmailOptions } from '@core/utils/mailgun.js';

export function createMockEmailClient(): EmailClient {
  return {
    sendHtmlEmail: vi.fn(async (_options: SendHtmlEmailOptions) => {}),
    sendRecommendationsEmail: vi.fn(async (options: SendEmailOptions) => {
      // Mock implementation - does nothing
      return Promise.resolve();
    }),
  };
}
