import { describe, it, expect } from 'vitest';
import { decryptSession, encryptSession } from './session-cookie.js';

describe('session cookie', () => {
  const session = {
    userId: '00000000-0000-0000-0000-000000000000',
    email: `${'a'.repeat(64)}@example.com`,
    refreshToken: 'r'.repeat(2000),
    expiresAt: 1790000000,
  };

  it('round-trips the session', async () => {
    expect(await decryptSession(await encryptSession(session))).toMatchObject(session);
  });

  it('stays under the 4096 byte browser limit with a large Cognito refresh token', async () => {
    expect(`session=${await encryptSession(session)}`.length).toBeLessThan(4096);
  });
});
