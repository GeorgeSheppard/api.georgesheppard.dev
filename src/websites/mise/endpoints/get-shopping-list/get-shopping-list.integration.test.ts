import { describe, expect, vi } from 'vitest';
import { v4 as uuidv4 } from 'uuid';
import { test } from '@test/fixtures.js';
import { createTestApp } from '@test/utils/app.js';
import { signJwt } from '@core/utils/jwt.js';
import { updateRecipe, putMealPlanForUser } from '@core/dynamodb/utilities.js';
import { IRecipe } from '@core/types/recipes.js';
import { Unit } from '@core/types/recipes.js';
import { IMealPlan } from '@core/types/meal-plan.js';
import type { ShoppingListItem } from '@websites/mise/endpoints/get-shopping-list/get-shopping-list.js';

vi.mock('@websites/mise/utils/ingredient-categoriser.js', () => ({
  categoriseIngredients: vi.fn(async (ingredients: string[]) => {
    const map: Record<string, string> = {};
    for (const ingredient of ingredients) {
      map[ingredient] = 'Other';
    }
    return map;
  }),
}));

vi.mock('@websites/mise/utils/ingredient-standardiser.js', () => ({
  standardiseIngredientNames: vi.fn(async (names: string[]) =>
    Object.fromEntries(names.map((name) => [name, name]))
  ),
}));

describe('Get Shopping List Endpoint', () => {
  test('should return empty shopping list when no meal plan exists', async ({ dynamoClient }) => {
    const app = await createTestApp({ dynamoClient });
    const userId = uuidv4();
    const token = await signJwt(userId);

    const response = await app.request(
      new Request('http://localhost/mise/shopping-list', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      })
    );

    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result).toEqual([]);
  });

  test('should aggregate ingredients from single recipe', async ({ dynamoClient }) => {
    const app = await createTestApp({ dynamoClient });
    const userId = uuidv4();
    const token = await signJwt(userId);
    const recipeId = uuidv4();
    const componentId = uuidv4();

    const recipe: IRecipe = {
      uuid: recipeId,
      name: 'Pasta Carbonara',
      description: 'Classic Italian pasta',
      images: [],
      components: [
        {
          uuid: componentId,
          name: 'Main Pasta',
          servings: 2,
          ingredients: [
            {
              name: 'Spaghetti',
              quantity: { unit: Unit.GRAM, value: 400 },
            },
            {
              name: 'Eggs',
              quantity: { unit: Unit.NUMBER, value: 3 },
            },
          ],
          instructions: [],
        },
      ],
    };

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayTimestamp = today.getTime();

    const mealPlan: IMealPlan = [
      {
        date: todayTimestamp,
        plan: [
          {
            recipeId,
            components: [
              {
                componentId,
                servings: 2,
              },
            ],
          },
        ],
      },
    ];

    await updateRecipe(dynamoClient.client, userId, recipe);
    await putMealPlanForUser(dynamoClient.client, userId, mealPlan);

    const response = await app.request(
      new Request('http://localhost/mise/shopping-list', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      })
    );

    expect(response.status).toBe(200);
    const result = (await response.json()) as ShoppingListItem[];

    expect(result).toHaveLength(2);
    const eggs = result.find((item) => item.ingredient === 'Eggs')!;
    const spaghetti = result.find((item) => item.ingredient === 'Spaghetti')!;
    expect(eggs).toBeDefined();
    expect(spaghetti).toBeDefined();
    expect(spaghetti.quantities[0].value).toBe(400);
    expect(spaghetti.quantities[0].unit).toBe(Unit.GRAM);
    expect(eggs.quantities[0].value).toBe(3);
    expect(eggs.quantities[0].unit).toBe(Unit.NUMBER);
    expect(spaghetti.meals).toEqual(['Pasta Carbonara']);
    expect(eggs.meals).toEqual(['Pasta Carbonara']);
  });

  test('should scale quantities based on servings', async ({ dynamoClient }) => {
    const app = await createTestApp({ dynamoClient });
    const userId = uuidv4();
    const token = await signJwt(userId);
    const recipeId = uuidv4();
    const componentId = uuidv4();

    const recipe: IRecipe = {
      uuid: recipeId,
      name: 'Risotto',
      description: 'Italian rice dish',
      images: [],
      components: [
        {
          uuid: componentId,
          name: 'Main Course',
          servings: 2,
          ingredients: [
            {
              name: 'Rice',
              quantity: { unit: Unit.GRAM, value: 300 },
            },
          ],
          instructions: [],
        },
      ],
    };

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayTimestamp = today.getTime();

    const mealPlan: IMealPlan = [
      {
        date: todayTimestamp,
        plan: [
          {
            recipeId,
            components: [
              {
                componentId,
                servings: 4,
              },
            ],
          },
        ],
      },
    ];

    await updateRecipe(dynamoClient.client, userId, recipe);
    await putMealPlanForUser(dynamoClient.client, userId, mealPlan);

    const response = await app.request(
      new Request('http://localhost/mise/shopping-list', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      })
    );

    expect(response.status).toBe(200);
    const result = (await response.json()) as ShoppingListItem[];

    expect(result).toHaveLength(1);
    const rice = result.find((item) => item.ingredient === 'Rice')!;
    expect(rice).toBeDefined();
    expect(rice.quantities[0].value).toBe(600);
    expect(rice.quantities[0].unit).toBe(Unit.GRAM);
  });

  test('should combine duplicate ingredients from multiple recipes', async ({ dynamoClient }) => {
    const app = await createTestApp({ dynamoClient });
    const userId = uuidv4();
    const token = await signJwt(userId);
    const recipeId1 = uuidv4();
    const recipeId2 = uuidv4();
    const componentId1 = uuidv4();
    const componentId2 = uuidv4();

    const recipe1: IRecipe = {
      uuid: recipeId1,
      name: 'Pasta Carbonara',
      description: 'Classic Italian pasta',
      images: [],
      components: [
        {
          uuid: componentId1,
          name: 'Main Pasta',
          servings: 2,
          ingredients: [
            {
              name: 'Eggs',
              quantity: { unit: Unit.NUMBER, value: 3 },
            },
          ],
          instructions: [],
        },
      ],
    };

    const recipe2: IRecipe = {
      uuid: recipeId2,
      name: 'Frittata',
      description: 'Italian egg dish',
      images: [],
      components: [
        {
          uuid: componentId2,
          name: 'Main Course',
          servings: 2,
          ingredients: [
            {
              name: 'Eggs',
              quantity: { unit: Unit.NUMBER, value: 6 },
            },
          ],
          instructions: [],
        },
      ],
    };

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayTimestamp = today.getTime();

    const mealPlan: IMealPlan = [
      {
        date: todayTimestamp,
        plan: [
          {
            recipeId: recipeId1,
            components: [
              {
                componentId: componentId1,
                servings: 2,
              },
            ],
          },
        ],
      },
      {
        date: todayTimestamp + 24 * 60 * 60 * 1000,
        plan: [
          {
            recipeId: recipeId2,
            components: [
              {
                componentId: componentId2,
                servings: 2,
              },
            ],
          },
        ],
      },
    ];

    await updateRecipe(dynamoClient.client, userId, recipe1);
    await updateRecipe(dynamoClient.client, userId, recipe2);
    await putMealPlanForUser(dynamoClient.client, userId, mealPlan);

    const response = await app.request(
      new Request('http://localhost/mise/shopping-list', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      })
    );

    expect(response.status).toBe(200);
    const result = (await response.json()) as ShoppingListItem[];
    expect(result).toHaveLength(1);
    const eggs = result.find((item) => item.ingredient === 'Eggs')!;
    expect(eggs).toBeDefined();
    expect(eggs.quantities[0].value).toBe(9);
    expect(eggs.quantities[0].unit).toBe(Unit.NUMBER);
    expect(eggs.meals).toContain('Pasta Carbonara');
    expect(eggs.meals).toContain('Frittata');
  });

  test('should filter by single date', async ({ dynamoClient }) => {
    const app = await createTestApp({ dynamoClient });
    const userId = uuidv4();
    const token = await signJwt(userId);
    const recipeId1 = uuidv4();
    const recipeId2 = uuidv4();
    const componentId1 = uuidv4();
    const componentId2 = uuidv4();

    const recipe1: IRecipe = {
      uuid: recipeId1,
      name: 'Monday Recipe',
      description: 'Recipe for Monday',
      images: [],
      components: [
        {
          uuid: componentId1,
          name: 'Main Course',
          servings: 1,
          ingredients: [
            {
              name: 'Flour',
              quantity: { unit: Unit.GRAM, value: 100 },
            },
          ],
          instructions: [],
        },
      ],
    };

    const recipe2: IRecipe = {
      uuid: recipeId2,
      name: 'Wednesday Recipe',
      description: 'Recipe for Wednesday',
      images: [],
      components: [
        {
          uuid: componentId2,
          name: 'Main Course',
          servings: 1,
          ingredients: [
            {
              name: 'Sugar',
              quantity: { unit: Unit.GRAM, value: 50 },
            },
          ],
          instructions: [],
        },
      ],
    };

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayTimestamp = today.getTime();

    const mealPlan: IMealPlan = [
      {
        date: todayTimestamp,
        plan: [
          {
            recipeId: recipeId1,
            components: [
              {
                componentId: componentId1,
                servings: 1,
              },
            ],
          },
        ],
      },
      {
        date: todayTimestamp + 2 * 24 * 60 * 60 * 1000,
        plan: [
          {
            recipeId: recipeId2,
            components: [
              {
                componentId: componentId2,
                servings: 1,
              },
            ],
          },
        ],
      },
    ];

    await updateRecipe(dynamoClient.client, userId, recipe1);
    await updateRecipe(dynamoClient.client, userId, recipe2);
    await putMealPlanForUser(dynamoClient.client, userId, mealPlan);

    const responseAll = await app.request(
      new Request('http://localhost/mise/shopping-list', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      })
    );

    expect(responseAll.status).toBe(200);
    const resultAll = (await responseAll.json()) as ShoppingListItem[];
    expect(resultAll).toHaveLength(2);

    // Filter to today only by passing single date timestamp
    const responseToday = await app.request(
      new Request(`http://localhost/mise/shopping-list?dates=${todayTimestamp}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      })
    );

    expect(responseToday.status).toBe(200);
    const resultToday = (await responseToday.json()) as ShoppingListItem[];
    expect(resultToday).toHaveLength(1);
    expect(resultToday[0].ingredient).toBe('Flour');
    expect(resultToday.some((item) => item.ingredient === 'Sugar')).toBe(false);
  });

  test('should filter by multiple dates', async ({ dynamoClient }) => {
    const app = await createTestApp({ dynamoClient });
    const userId = uuidv4();
    const token = await signJwt(userId);
    const recipeId1 = uuidv4();
    const recipeId2 = uuidv4();
    const recipeId3 = uuidv4();
    const componentId = uuidv4();

    const recipe1: IRecipe = {
      uuid: recipeId1,
      name: 'Recipe Monday',
      description: 'Recipe for Monday',
      images: [],
      components: [
        {
          uuid: componentId,
          name: 'Main Course',
          servings: 1,
          ingredients: [
            {
              name: 'Butter',
              quantity: { unit: Unit.GRAM, value: 50 },
            },
          ],
          instructions: [],
        },
      ],
    };

    const recipe2: IRecipe = {
      uuid: recipeId2,
      name: 'Recipe Tuesday',
      description: 'Recipe for Tuesday',
      images: [],
      components: [
        {
          uuid: componentId,
          name: 'Main Course',
          servings: 1,
          ingredients: [
            {
              name: 'Milk',
              quantity: { unit: Unit.LITER, value: 1 },
            },
          ],
          instructions: [],
        },
      ],
    };

    const recipe3: IRecipe = {
      uuid: recipeId3,
      name: 'Recipe Wednesday',
      description: 'Recipe for Wednesday',
      images: [],
      components: [
        {
          uuid: componentId,
          name: 'Main Course',
          servings: 1,
          ingredients: [
            {
              name: 'Cheese',
              quantity: { unit: Unit.GRAM, value: 100 },
            },
          ],
          instructions: [],
        },
      ],
    };

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayTimestamp = today.getTime();

    const mealPlan: IMealPlan = [
      {
        date: todayTimestamp,
        plan: [
          {
            recipeId: recipeId1,
            components: [
              {
                componentId,
                servings: 1,
              },
            ],
          },
        ],
      },
      {
        date: todayTimestamp + 24 * 60 * 60 * 1000,
        plan: [
          {
            recipeId: recipeId2,
            components: [
              {
                componentId,
                servings: 1,
              },
            ],
          },
        ],
      },
      {
        date: todayTimestamp + 2 * 24 * 60 * 60 * 1000,
        plan: [
          {
            recipeId: recipeId3,
            components: [
              {
                componentId,
                servings: 1,
              },
            ],
          },
        ],
      },
    ];

    await updateRecipe(dynamoClient.client, userId, recipe1);
    await updateRecipe(dynamoClient.client, userId, recipe2);
    await updateRecipe(dynamoClient.client, userId, recipe3);
    await putMealPlanForUser(dynamoClient.client, userId, mealPlan);

    // Filter to today and tomorrow using timestamps
    const tomorrowTimestamp = todayTimestamp + 24 * 60 * 60 * 1000;
    const responseRange = await app.request(
      new Request(
        `http://localhost/mise/shopping-list?dates=${todayTimestamp}&dates=${tomorrowTimestamp}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      )
    );

    expect(responseRange.status).toBe(200);
    const resultRange = (await responseRange.json()) as ShoppingListItem[];
    expect(resultRange).toHaveLength(2);
    expect(resultRange.some((item) => item.ingredient === 'Butter')).toBe(true);
    expect(resultRange.some((item) => item.ingredient === 'Milk')).toBe(true);
    expect(resultRange.some((item) => item.ingredient === 'Cheese')).toBe(false);
  });

  test('should handle empty dates array', async ({ dynamoClient }) => {
    const app = await createTestApp({ dynamoClient });
    const userId = uuidv4();
    const token = await signJwt(userId);
    const recipeId = uuidv4();
    const componentId = uuidv4();

    const recipe: IRecipe = {
      uuid: recipeId,
      name: 'Test Recipe',
      description: 'Test',
      images: [],
      components: [
        {
          uuid: componentId,
          name: 'Main',
          servings: 1,
          ingredients: [
            {
              name: 'Yeast',
              quantity: { unit: Unit.GRAM, value: 7 },
            },
          ],
          instructions: [],
        },
      ],
    };

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayTimestamp = today.getTime();

    const mealPlan: IMealPlan = [
      {
        date: todayTimestamp,
        plan: [
          {
            recipeId,
            components: [
              {
                componentId,
                servings: 1,
              },
            ],
          },
        ],
      },
    ];

    await updateRecipe(dynamoClient.client, userId, recipe);
    await putMealPlanForUser(dynamoClient.client, userId, mealPlan);

    // Empty dates array should return all dates
    const responseEmpty = await app.request(
      new Request('http://localhost/mise/shopping-list', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      })
    );

    expect(responseEmpty.status).toBe(200);
    const resultEmpty = (await responseEmpty.json()) as ShoppingListItem[];
    expect(resultEmpty).toHaveLength(1);
    expect(resultEmpty[0].ingredient).toBe('Yeast');
  });

  test('should return empty shopping list when dates do not match any meal plans', async ({
    dynamoClient,
  }) => {
    const app = await createTestApp({ dynamoClient });
    const userId = uuidv4();
    const token = await signJwt(userId);
    const recipeId = uuidv4();
    const componentId = uuidv4();

    const recipe: IRecipe = {
      uuid: recipeId,
      name: 'Test Recipe',
      description: 'Test',
      images: [],
      components: [
        {
          uuid: componentId,
          name: 'Main',
          servings: 1,
          ingredients: [
            {
              name: 'Salt',
              quantity: { unit: Unit.GRAM, value: 5 },
            },
          ],
          instructions: [],
        },
      ],
    };

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayTimestamp = today.getTime();

    const mealPlan: IMealPlan = [
      {
        date: todayTimestamp,
        plan: [
          {
            recipeId,
            components: [
              {
                componentId,
                servings: 1,
              },
            ],
          },
        ],
      },
    ];

    await updateRecipe(dynamoClient.client, userId, recipe);
    await putMealPlanForUser(dynamoClient.client, userId, mealPlan);

    // Filter with dates that do not match any meal plan dates
    const responseNoMatch = await app.request(
      new Request('http://localhost/mise/shopping-list?dates=15%2F08%2F2024&dates=20%2F08%2F2024', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      })
    );

    expect(responseNoMatch.status).toBe(200);
    const resultNoMatch = (await responseNoMatch.json()) as ShoppingListItem[];
    expect(resultNoMatch).toHaveLength(0);
  });

  test('should filter by dates using bracket notation', async ({ dynamoClient }) => {
    const app = await createTestApp({ dynamoClient });
    const userId = uuidv4();
    const token = await signJwt(userId);
    const recipeId1 = uuidv4();
    const recipeId2 = uuidv4();
    const componentId1 = uuidv4();
    const componentId2 = uuidv4();

    const recipe1: IRecipe = {
      uuid: recipeId1,
      name: 'Monday Recipe',
      description: 'Recipe for Monday',
      images: [],
      components: [
        {
          uuid: componentId1,
          name: 'Main Course',
          servings: 1,
          ingredients: [
            {
              name: 'Flour',
              quantity: { unit: Unit.GRAM, value: 100 },
            },
          ],
          instructions: [],
        },
      ],
    };

    const recipe2: IRecipe = {
      uuid: recipeId2,
      name: 'Wednesday Recipe',
      description: 'Recipe for Wednesday',
      images: [],
      components: [
        {
          uuid: componentId2,
          name: 'Main Course',
          servings: 1,
          ingredients: [
            {
              name: 'Sugar',
              quantity: { unit: Unit.GRAM, value: 50 },
            },
          ],
          instructions: [],
        },
      ],
    };

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayTimestamp = today.getTime();

    const mealPlan: IMealPlan = [
      {
        date: todayTimestamp,
        plan: [
          {
            recipeId: recipeId1,
            components: [
              {
                componentId: componentId1,
                servings: 1,
              },
            ],
          },
        ],
      },
      {
        date: todayTimestamp + 2 * 24 * 60 * 60 * 1000,
        plan: [
          {
            recipeId: recipeId2,
            components: [
              {
                componentId: componentId2,
                servings: 1,
              },
            ],
          },
        ],
      },
    ];

    await updateRecipe(dynamoClient.client, userId, recipe1);
    await updateRecipe(dynamoClient.client, userId, recipe2);
    await putMealPlanForUser(dynamoClient.client, userId, mealPlan);

    // Filter using bracket notation: dates[]=timestamp
    const responseToday = await app.request(
      new Request(`http://localhost/mise/shopping-list?dates=${todayTimestamp}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      })
    );

    expect(responseToday.status).toBe(200);
    const resultToday = (await responseToday.json()) as ShoppingListItem[];
    expect(resultToday).toHaveLength(1);
    expect(resultToday[0].ingredient).toBe('Flour');
    expect(resultToday.some((item) => item.ingredient === 'Sugar')).toBe(false);
  });

  test('should require authentication', async ({ dynamoClient }) => {
    const app = await createTestApp({ dynamoClient });

    const response = await app.request(
      new Request('http://localhost/mise/shopping-list', {
        method: 'GET',
      })
    );

    expect(response.status).toBe(401);
  });
});
