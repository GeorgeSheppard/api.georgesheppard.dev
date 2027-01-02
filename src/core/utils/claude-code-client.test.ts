import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ClaudeCodeClient } from './claude-code-client.js';

const request = {
  model: 'test-model',
  system: 'Be brief',
  prompt: 'Hello',
  schema: z.object({ input: z.string(), args: z.array(z.string()), env: z.array(z.string()) }),
};

describe('ClaudeCodeClient', () => {
  let directory: string;
  beforeAll(() => {
    directory = mkdtempSync(path.join(tmpdir(), 'claude-code-client-'));
  });
  afterAll(() => rmSync(directory, { recursive: true }));

  const fakeCli = (name: string, script: string) => {
    const file = path.join(directory, name);
    writeFileSync(file, `#!/usr/bin/env node\n${script}`);
    chmodSync(file, 0o755);
    return new ClaudeCodeClient('token', file);
  };

  it('sends the prompt on stdin and hides unrelated environment variables', async () => {
    const client = fakeCli(
      'echo',
      `const input = require('fs').readFileSync(0, 'utf8');
       const structured_output = { input, args: process.argv.slice(2), env: Object.keys(process.env) };
       console.log(JSON.stringify({ type: 'system' }));
       console.log(JSON.stringify({ is_error: false, result: '', structured_output }));`
    );
    const { input, args, env } = await client.generate({ ...request, images: ['cG5n'] });

    expect(JSON.parse(input).message.content).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'cG5n' } },
      { type: 'text', text: 'Hello' },
    ]);
    expect(args[args.indexOf('--model') + 1]).toBe('test-model');
    expect(JSON.parse(args[args.indexOf('--json-schema') + 1])).toMatchObject({ type: 'object' });
    expect(env).toContain('CLAUDE_CODE_OAUTH_TOKEN');
    expect(env).not.toContain('OPENAI_API_KEY');
    expect(env).not.toContain('DATABASE_PASSWORD');
  });

  it('reports why Claude Code failed, even on a non-zero exit', async () => {
    const client = fakeCli(
      'unauthenticated',
      `console.log(JSON.stringify({ is_error: true, result: '401 Invalid bearer token' }));
       process.exitCode = 1;`
    );
    await expect(client.generate(request)).rejects.toThrow('401 Invalid bearer token');
  });

  it('reports stderr when there is no output', async () => {
    const client = fakeCli('crash', `console.error('bad flag'); process.exitCode = 1;`);
    await expect(client.generate(request)).rejects.toThrow('exited with 1: bad flag');
  });

  it('rejects output that does not match the schema', async () => {
    const client = fakeCli('no-output', `console.log(JSON.stringify({ is_error: false }));`);
    await expect(client.generate(request)).rejects.toThrow(z.ZodError);
  });

  it('fails when the command is missing or no token is set', async () => {
    await expect(new ClaudeCodeClient('token', '/missing').generate(request)).rejects.toThrow(
      'ENOENT'
    );
    await expect(new ClaudeCodeClient(undefined).generate(request)).rejects.toThrow(
      'CLAUDE_CODE_OAUTH_TOKEN is not set'
    );
  });
});
