import { z } from 'zod';
import { logger } from '@core/telemetry/logger.js';
import { OpenAIClientWrapper } from '@core/utils/openai-client.js';

export type IngredientNameMap = Record<string, string>;

const SYSTEM_PROMPT = `You standardise ingredient names for a combined shopping list. You are given a JSON array of ingredient names taken from several recipes.

For every name, return the standard name it should be listed under so that duplicates collapse into one line:
- Group names that refer to the same thing you would buy, e.g. "Pepper", "Black pepper", "Black Pepper" and "Ground black pepper" all become "Black pepper".
- Ignore differences in case, plurals and preparation notes ("Onions, diced" is "Onion").
- Keep genuinely different products apart, e.g. "Red onion" and "Onion", or "Black pepper" and "Red pepper".
- Use sentence case and the most common form of the name.

Return exactly one entry per input name, with "original" copied exactly from the input.`;

const StandardisedNamesSchema = z.object({
  ingredients: z.array(
    z.object({
      original: z.string(),
      standard: z.string(),
    })
  ),
});

function caseInsensitiveMap(names: string[]): IngredientNameMap {
  const firstSeen = new Map<string, string>();
  const result: IngredientNameMap = {};
  for (const name of names) {
    const key = name.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!firstSeen.has(key)) firstSeen.set(key, name.trim());
    result[name] = firstSeen.get(key) as string;
  }
  return result;
}

export async function standardiseIngredientNames(
  names: string[],
  openaiClient: OpenAIClientWrapper
): Promise<IngredientNameMap> {
  const fallback = caseInsensitiveMap(names);
  if (names.length < 2) return fallback;

  try {
    const completion = await openaiClient.getClient().chat.completions.create({
      model: 'gpt-6-luna',
      reasoning_effort: 'none',
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: JSON.stringify(names) },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'standardised_ingredients',
          strict: true,
          schema: z.toJSONSchema(StandardisedNamesSchema),
        },
      },
      temperature: 0,
    });

    const content = completion.choices[0]?.message?.content;
    if (!content) throw new Error('No response from OpenAI');

    const { ingredients } = StandardisedNamesSchema.parse(JSON.parse(content));
    const standardised = Object.fromEntries(
      ingredients
        .filter(({ original, standard }) => original in fallback && standard.trim())
        .map(({ original, standard }) => [original, standard.trim()])
    );

    // Names the model skipped keep their case-insensitive grouping; the second pass
    // makes sure differently-cased standard names still collapse together.
    const combined = { ...fallback, ...standardised };
    const canonical = caseInsensitiveMap(Object.values(combined));
    return Object.fromEntries(names.map((name) => [name, canonical[combined[name]]]));
  } catch (error) {
    logger.warn('Failed to standardise ingredient names, falling back to case matching', error);
    return fallback;
  }
}
