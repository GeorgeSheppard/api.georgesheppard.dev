import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { OpenAIClientWrapper } from '@core/utils/openai-client.js';

vi.mock('@core/telemetry/logger.js', () => ({
  logger: { warn: vi.fn() },
}));

import { standardiseIngredientNames } from './ingredient-standardiser.js';

const create = vi.fn();
const openaiClient = {
  getClient: () => ({ chat: { completions: { create } } }),
} as unknown as OpenAIClientWrapper;

function openaiResponse(ingredients: Array<{ original: string; standard: string }>) {
  return { choices: [{ message: { content: JSON.stringify({ ingredients }) } }] };
}

describe('standardiseIngredientNames', () => {
  beforeEach(() => {
    create.mockReset();
  });

  it('should not call OpenAI for fewer than two ingredients', async () => {
    expect(await standardiseIngredientNames([], openaiClient)).toEqual({});
    expect(await standardiseIngredientNames(['Salt'], openaiClient)).toEqual({ Salt: 'Salt' });
    expect(create).not.toHaveBeenCalled();
  });

  it('should map each name to its standard name', async () => {
    create.mockResolvedValue(
      openaiResponse([
        { original: 'Pepper', standard: 'Black pepper' },
        { original: 'Black Pepper', standard: 'Black pepper' },
        { original: 'Red onions', standard: 'Red onion' },
      ])
    );

    const result = await standardiseIngredientNames(
      ['Pepper', 'Black Pepper', 'Red onions'],
      openaiClient
    );

    expect(result).toEqual({
      Pepper: 'Black pepper',
      'Black Pepper': 'Black pepper',
      'Red onions': 'Red onion',
    });
  });

  it('should collapse standard names that only differ by case', async () => {
    create.mockResolvedValue(
      openaiResponse([
        { original: 'Pepper', standard: 'Black pepper' },
        { original: 'Black Pepper', standard: 'Black Pepper' },
      ])
    );

    const result = await standardiseIngredientNames(['Pepper', 'Black Pepper'], openaiClient);

    expect(result).toEqual({ Pepper: 'Black pepper', 'Black Pepper': 'Black pepper' });
  });

  it('should fall back to case-insensitive matching for names the model skipped', async () => {
    create.mockResolvedValue(openaiResponse([{ original: 'Garlic', standard: 'Garlic' }]));

    const result = await standardiseIngredientNames(
      ['Garlic', 'Black Pepper', 'black pepper'],
      openaiClient
    );

    expect(result).toEqual({
      Garlic: 'Garlic',
      'Black Pepper': 'Black Pepper',
      'black pepper': 'Black Pepper',
    });
  });

  it('should fall back to case-insensitive matching when OpenAI fails', async () => {
    create.mockRejectedValue(new Error('OpenAI down'));

    const result = await standardiseIngredientNames(
      ['Black Pepper', 'black pepper', 'Salt'],
      openaiClient
    );

    expect(result).toEqual({
      'Black Pepper': 'Black Pepper',
      'black pepper': 'Black Pepper',
      Salt: 'Salt',
    });
  });
});
