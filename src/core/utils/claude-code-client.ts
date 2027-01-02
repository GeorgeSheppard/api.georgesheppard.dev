import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { z } from 'zod';
import { logger } from '@core/telemetry/logger.js';

const TIMEOUT_MS = 15 * 60 * 1000;

const ResultSchema = z.object({
  is_error: z.boolean(),
  result: z.string().optional(),
  structured_output: z.unknown().optional(),
  num_turns: z.number().optional(),
  total_cost_usd: z.number().optional().describe('What the run would cost at API prices'),
});

export interface StructuredPrompt<T extends z.ZodType> {
  model: string;
  system: string;
  prompt: string;
  schema: T;
}

export abstract class StructuredGenerator {
  abstract generate<T extends z.ZodType>(request: StructuredPrompt<T>): Promise<z.infer<T>>;
}

// Runs the Claude Code CLI, so usage counts against the token owner's Claude plan
export class ClaudeCodeClient implements StructuredGenerator {
  constructor(
    private readonly token: string | undefined,
    private readonly command = 'claude'
  ) {}

  async generate<T extends z.ZodType>({
    model,
    system,
    prompt,
    schema,
  }: StructuredPrompt<T>): Promise<z.infer<T>> {
    if (!this.token) throw new Error('CLAUDE_CODE_OAUTH_TOKEN is not set');

    const stdout = await this.run(this.token, prompt, [
      '--print',
      '--model',
      model,
      '--output-format',
      'json',
      '--json-schema',
      JSON.stringify(z.toJSONSchema(schema, { target: 'draft-7' })),
      '--system-prompt',
      system,
      '--tools',
      'WebSearch',
      '--allowedTools',
      'WebSearch',
      '--setting-sources',
      '',
      '--strict-mcp-config',
      '--no-session-persistence',
      '--disable-slash-commands',
    ]);

    const result = ResultSchema.parse(JSON.parse(stdout));
    if (result.is_error) throw new Error(`Claude Code failed: ${result.result}`);
    logger.info(
      `Claude Code run: ${result.num_turns} turns, worth $${result.total_cost_usd?.toFixed(2)} at API prices`
    );
    return schema.parse(result.structured_output);
  }

  private run(token: string, input: string, args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.command, args, {
        cwd: tmpdir(),
        timeout: TIMEOUT_MS,
        // Only what the CLI needs: the rest of process.env holds unrelated secrets
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          CLAUDE_CODE_OAUTH_TOKEN: token,
          DISABLE_AUTOUPDATER: '1',
        },
      });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk));
      child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk));
      child.on('error', reject);
      // A failed run exits non-zero but still explains itself on stdout
      child.on('close', (code, signal) =>
        stdout.trim()
          ? resolve(stdout)
          : reject(new Error(`Claude Code exited with ${code ?? signal}: ${stderr.trim()}`))
      );
      // The process can exit before reading its input; 'close' reports why
      child.stdin.on('error', () => {});
      child.stdin.end(input);
    });
  }
}
