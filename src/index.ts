#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  getClient,
  formatRecipeSummary,
  formatRecipeDetails,
  formatMealEvent,
  formatCollection,
  Recipe,
  RecipeCollection,
  MealPlanningLabel,
} from "./anylist-client.js";

const server = new McpServer({
  name: "anylist-mcp-server",
  version: "1.0.0",
});

// Cache for recipe collections (SDK doesn't expose a direct getter)
let recipeCollectionsCache: RecipeCollection[] = [];

// Helper to get recipes and collections
async function getRecipesAndCollections() {
  const client = await getClient();
  const recipes = await client.getRecipes(true);

  // Extract collections from the raw user data if available
  // Note: The SDK doesn't expose collections directly, so we track created ones
  return { recipes, collections: recipeCollectionsCache };
}

// Helper to find recipe by name or ID
async function findRecipe(
  nameOrId: string
): Promise<{ recipe: Recipe; recipes: Recipe[] } | null> {
  const client = await getClient();
  const recipes = await client.getRecipes(true);

  const recipe = recipes.find(
    (r) =>
      r.identifier === nameOrId ||
      r.name.toLowerCase() === nameOrId.toLowerCase()
  );

  return recipe ? { recipe, recipes } : null;
}

// Helper to find collection by name or ID
function findCollection(nameOrId: string): RecipeCollection | undefined {
  return recipeCollectionsCache.find(
    (c) =>
      c.identifier === nameOrId ||
      c.name.toLowerCase() === nameOrId.toLowerCase()
  );
}

// Helper to get meal planning labels (meal types)
async function getMealLabels(): Promise<MealPlanningLabel[]> {
  const client = await getClient();
  await client.getMealPlanningCalendarEvents(true);
  return client.mealPlanningCalendarEventLabels || [];
}

// ============================================================================
// RECIPE TOOLS
// ============================================================================

server.tool(
  "list_recipes",
  "Get all recipes, optionally filtered by collection",
  {
    collection_name: z
      .string()
      .optional()
      .describe("Optional collection name to filter recipes"),
  },
  async ({ collection_name }) => {
    try {
      const { recipes, collections } = await getRecipesAndCollections();

      let filteredRecipes = recipes;

      if (collection_name) {
        const collection = collections.find(
          (c) => c.name.toLowerCase() === collection_name.toLowerCase()
        );
        if (!collection) {
          return {
            content: [
              {
                type: "text" as const,
                text: `Collection "${collection_name}" not found`,
              },
            ],
          };
        }
        filteredRecipes = recipes.filter((r) =>
          collection.recipeIds.includes(r.identifier)
        );
      }

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                count: filteredRecipes.length,
                recipes: filteredRecipes.map(formatRecipeSummary),
              },
              null,
              2
            ),
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text" as const,
            text: `Error listing recipes: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
        isError: true,
      };
    }
  }
);

server.tool(
  "get_recipe",
  "Get full details of a recipe including ingredients and preparation steps",
  {
    recipe: z.string().describe("Recipe name or ID"),
  },
  async ({ recipe: recipeNameOrId }) => {
    try {
      const result = await findRecipe(recipeNameOrId);

      if (!result) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Recipe "${recipeNameOrId}" not found`,
            },
          ],
        };
      }

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(formatRecipeDetails(result.recipe), null, 2),
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text" as const,
            text: `Error getting recipe: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
        isError: true,
      };
    }
  }
);

server.tool(
  "search_recipes",
  "Search recipes by name or ingredient",
  {
    query: z.string().describe("Search query (matches recipe name or ingredient names)"),
  },
  async ({ query }) => {
    try {
      const client = await getClient();
      const recipes = await client.getRecipes(true);

      const queryLower = query.toLowerCase();
      const matchedRecipes = recipes.filter((recipe) => {
        // Match by recipe name
        if (recipe.name.toLowerCase().includes(queryLower)) {
          return true;
        }
        // Match by ingredient name
        return recipe.ingredients.some(
          (ing) =>
            ing.name?.toLowerCase().includes(queryLower) ||
            ing.rawIngredient?.toLowerCase().includes(queryLower)
        );
      });

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                query,
                count: matchedRecipes.length,
                recipes: matchedRecipes.map(formatRecipeSummary),
              },
              null,
              2
            ),
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text" as const,
            text: `Error searching recipes: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
        isError: true,
      };
    }
  }
);

server.tool(
  "create_recipe",
  "Create a new recipe",
  {
    name: z.string().describe("Recipe name"),
    ingredients: z
      .array(
        z.object({
          name: z.string().describe("Ingredient name"),
          quantity: z.string().optional().describe("Quantity (e.g., '2 cups')"),
          note: z.string().optional().describe("Additional note for ingredient"),
        })
      )
      .describe("List of ingredients"),
    preparation_steps: z
      .array(z.string())
      .describe("Step-by-step preparation instructions"),
    prep_time: z
      .number()
      .optional()
      .describe("Preparation time in minutes"),
    cook_time: z
      .number()
      .optional()
      .describe("Cooking time in minutes"),
    servings: z.string().optional().describe("Number of servings (e.g., '4')"),
    note: z.string().optional().describe("Recipe description or notes"),
    source_name: z
      .string()
      .optional()
      .describe("Source name (e.g., 'Bon Appétit')"),
    source_url: z.string().optional().describe("URL to original recipe"),
    rating: z
      .number()
      .min(1)
      .max(5)
      .optional()
      .describe("Rating from 1-5"),
  },
  async ({
    name,
    ingredients,
    preparation_steps,
    prep_time,
    cook_time,
    servings,
    note,
    source_name,
    source_url,
    rating,
  }) => {
    try {
      const client = await getClient();

      const recipe = await client.createRecipe({
        name,
        ingredients: ingredients.map((i) => ({
          name: i.name,
          quantity: i.quantity,
          note: i.note,
          rawIngredient: i.quantity ? `${i.quantity} ${i.name}` : i.name,
        })),
        preparationSteps: preparation_steps,
        prepTime: prep_time,
        cookTime: cook_time,
        servings,
        note,
        sourceName: source_name,
        sourceUrl: source_url,
        rating,
      });

      await recipe.save();

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                success: true,
                message: `Recipe "${name}" created successfully`,
                recipe: formatRecipeDetails(recipe),
              },
              null,
              2
            ),
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text" as const,
            text: `Error creating recipe: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
        isError: true,
      };
    }
  }
);

server.tool(
  "update_recipe",
  "Update an existing recipe",
  {
    recipe: z.string().describe("Recipe name or ID to update"),
    name: z.string().optional().describe("New recipe name"),
    ingredients: z
      .array(
        z.object({
          name: z.string().describe("Ingredient name"),
          quantity: z.string().optional().describe("Quantity"),
          note: z.string().optional().describe("Note"),
        })
      )
      .optional()
      .describe("New list of ingredients (replaces existing)"),
    preparation_steps: z
      .array(z.string())
      .optional()
      .describe("New preparation steps (replaces existing)"),
    prep_time: z.number().optional().describe("Preparation time in minutes"),
    cook_time: z.number().optional().describe("Cooking time in minutes"),
    servings: z.string().optional().describe("Number of servings"),
    note: z.string().optional().describe("Recipe notes"),
    source_name: z.string().optional().describe("Source name"),
    source_url: z.string().optional().describe("Source URL"),
    rating: z.number().min(1).max(5).optional().describe("Rating 1-5"),
  },
  async ({
    recipe: recipeNameOrId,
    name,
    ingredients,
    preparation_steps,
    prep_time,
    cook_time,
    servings,
    note,
    source_name,
    source_url,
    rating,
  }) => {
    try {
      const result = await findRecipe(recipeNameOrId);

      if (!result) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Recipe "${recipeNameOrId}" not found`,
            },
          ],
        };
      }

      const { recipe } = result;

      // Update fields if provided
      if (name !== undefined) recipe.name = name;
      if (note !== undefined) recipe.note = note;
      if (prep_time !== undefined) recipe.prepTime = prep_time;
      if (cook_time !== undefined) recipe.cookTime = cook_time;
      if (servings !== undefined) recipe.servings = servings;
      if (source_name !== undefined) recipe.sourceName = source_name;
      if (source_url !== undefined) recipe.sourceUrl = source_url;
      if (rating !== undefined) recipe.rating = rating;
      if (preparation_steps !== undefined)
        recipe.preparationSteps = preparation_steps;

      if (ingredients !== undefined) {
        // Recipe.save() needs instances of the SDK's Ingredient class, which it
        // doesn't export, so take them from a temporary recipe we never save.
        const client = await getClient();
        const { ingredients: sdkIngredients } = await client.createRecipe({
          ingredients: ingredients.map((i) => ({
            name: i.name,
            quantity: i.quantity,
            note: i.note,
            rawIngredient: i.quantity ? `${i.quantity} ${i.name}` : i.name,
          })),
        });
        recipe.ingredients = sdkIngredients;
      }

      await recipe.save();

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                success: true,
                message: `Recipe "${recipe.name}" updated successfully`,
                recipe: formatRecipeDetails(recipe),
              },
              null,
              2
            ),
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text" as const,
            text: `Error updating recipe: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
        isError: true,
      };
    }
  }
);

server.tool(
  "delete_recipe",
  "Delete a recipe",
  {
    recipe: z.string().describe("Recipe name or ID to delete"),
  },
  async ({ recipe: recipeNameOrId }) => {
    try {
      const result = await findRecipe(recipeNameOrId);

      if (!result) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Recipe "${recipeNameOrId}" not found`,
            },
          ],
        };
      }

      const recipeName = result.recipe.name;
      await result.recipe.delete();

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                success: true,
                message: `Recipe "${recipeName}" deleted successfully`,
              },
              null,
              2
            ),
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text" as const,
            text: `Error deleting recipe: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
        isError: true,
      };
    }
  }
);

// ============================================================================
// RECIPE COLLECTION TOOLS
// ============================================================================

server.tool(
  "list_recipe_collections",
  "Get all recipe collections",
  {},
  async () => {
    try {
      const { recipes, collections } = await getRecipesAndCollections();

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                count: collections.length,
                collections: collections.map((c) =>
                  formatCollection(c, recipes)
                ),
              },
              null,
              2
            ),
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text" as const,
            text: `Error listing collections: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
        isError: true,
      };
    }
  }
);

server.tool(
  "create_recipe_collection",
  "Create a new recipe collection",
  {
    name: z.string().describe("Collection name"),
  },
  async ({ name }) => {
    try {
      const client = await getClient();
      await client.getRecipes(true); // Ensure recipe data is loaded

      const collection = client.createRecipeCollection({ name });
      await collection.save();

      // Add to cache
      recipeCollectionsCache.push(collection);

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                success: true,
                message: `Collection "${name}" created successfully`,
                collection: {
                  id: collection.identifier,
                  name: collection.name,
                  recipeCount: 0,
                },
              },
              null,
              2
            ),
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text" as const,
            text: `Error creating collection: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
        isError: true,
      };
    }
  }
);

server.tool(
  "add_recipe_to_collection",
  "Add a recipe to a collection",
  {
    recipe: z.string().describe("Recipe name or ID"),
    collection: z.string().describe("Collection name or ID"),
  },
  async ({ recipe: recipeNameOrId, collection: collectionNameOrId }) => {
    try {
      const recipeResult = await findRecipe(recipeNameOrId);
      if (!recipeResult) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Recipe "${recipeNameOrId}" not found`,
            },
          ],
        };
      }

      const collection = findCollection(collectionNameOrId);
      if (!collection) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Collection "${collectionNameOrId}" not found`,
            },
          ],
        };
      }

      await collection.addRecipe(recipeResult.recipe.identifier);

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                success: true,
                message: `Added "${recipeResult.recipe.name}" to collection "${collection.name}"`,
              },
              null,
              2
            ),
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text" as const,
            text: `Error adding recipe to collection: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
        isError: true,
      };
    }
  }
);

server.tool(
  "remove_recipe_from_collection",
  "Remove a recipe from a collection",
  {
    recipe: z.string().describe("Recipe name or ID"),
    collection: z.string().describe("Collection name or ID"),
  },
  async ({ recipe: recipeNameOrId, collection: collectionNameOrId }) => {
    try {
      const recipeResult = await findRecipe(recipeNameOrId);
      if (!recipeResult) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Recipe "${recipeNameOrId}" not found`,
            },
          ],
        };
      }

      const collection = findCollection(collectionNameOrId);
      if (!collection) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Collection "${collectionNameOrId}" not found`,
            },
          ],
        };
      }

      await collection.removeRecipe(recipeResult.recipe.identifier);

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                success: true,
                message: `Removed "${recipeResult.recipe.name}" from collection "${collection.name}"`,
              },
              null,
              2
            ),
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text" as const,
            text: `Error removing recipe from collection: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
        isError: true,
      };
    }
  }
);

server.tool(
  "delete_recipe_collection",
  "Delete a recipe collection",
  {
    collection: z.string().describe("Collection name or ID to delete"),
  },
  async ({ collection: collectionNameOrId }) => {
    try {
      const collection = findCollection(collectionNameOrId);
      if (!collection) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Collection "${collectionNameOrId}" not found`,
            },
          ],
        };
      }

      const collectionName = collection.name;
      await collection.delete();

      // Remove from cache
      recipeCollectionsCache = recipeCollectionsCache.filter(
        (c) => c.identifier !== collection.identifier
      );

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                success: true,
                message: `Collection "${collectionName}" deleted successfully`,
              },
              null,
              2
            ),
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text" as const,
            text: `Error deleting collection: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
        isError: true,
      };
    }
  }
);

// ============================================================================
// MEAL PLANNING TOOLS
// ============================================================================

server.tool(
  "create_meal_plan",
  "Schedule a recipe on the meal planning calendar",
  {
    recipe: z.string().describe("Recipe name or ID"),
    date: z
      .string()
      .describe("Date for the meal (YYYY-MM-DD format)"),
    meal_type: z
      .enum(["breakfast", "lunch", "dinner", "snack"])
      .optional()
      .describe("Type of meal"),
    title: z
      .string()
      .optional()
      .describe("Custom title (defaults to recipe name)"),
    details: z.string().optional().describe("Additional details or notes"),
  },
  async ({ recipe: recipeNameOrId, date, meal_type, title, details }) => {
    try {
      const client = await getClient();

      // Get recipe
      const recipeResult = await findRecipe(recipeNameOrId);
      if (!recipeResult) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Recipe "${recipeNameOrId}" not found`,
            },
          ],
        };
      }

      // Get meal planning labels to find the meal type
      const labels = await getMealLabels();
      let labelId: string | undefined;

      if (meal_type) {
        const label = labels.find(
          (l) => l.name.toLowerCase() === meal_type.toLowerCase()
        );
        if (label) {
          labelId = label.identifier;
        }
      }

      // Create the event
      const event = await client.createEvent({
        date: new Date(date),
        recipeId: recipeResult.recipe.identifier,
        labelId,
        title: title || recipeResult.recipe.name,
        details,
      });

      await event.save();

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                success: true,
                message: `Scheduled "${recipeResult.recipe.name}" for ${date}${meal_type ? ` (${meal_type})` : ""}`,
                event: formatMealEvent(event),
              },
              null,
              2
            ),
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text" as const,
            text: `Error creating meal plan: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
        isError: true,
      };
    }
  }
);

server.tool(
  "get_meal_plan",
  "Get planned meals for a date range",
  {
    start_date: z.string().describe("Start date (YYYY-MM-DD format)"),
    end_date: z
      .string()
      .optional()
      .describe("End date (YYYY-MM-DD format, defaults to start_date)"),
  },
  async ({ start_date, end_date }) => {
    try {
      const client = await getClient();
      const events = await client.getMealPlanningCalendarEvents(true);

      const startDateObj = new Date(start_date);
      const endDateObj = end_date ? new Date(end_date) : startDateObj;

      // Set time to start/end of day for comparison
      startDateObj.setHours(0, 0, 0, 0);
      endDateObj.setHours(23, 59, 59, 999);

      const filteredEvents = events.filter((event) => {
        const eventDate = new Date(event.date);
        eventDate.setHours(12, 0, 0, 0); // Normalize to noon
        return eventDate >= startDateObj && eventDate <= endDateObj;
      });

      // Sort by date
      filteredEvents.sort(
        (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
      );

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                startDate: start_date,
                endDate: end_date || start_date,
                count: filteredEvents.length,
                meals: filteredEvents.map(formatMealEvent),
              },
              null,
              2
            ),
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text" as const,
            text: `Error getting meal plan: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
        isError: true,
      };
    }
  }
);

// ============================================================================
// SERVER STARTUP
// ============================================================================

async function main() {
  // stdout carries the MCP message stream, but the anylist SDK logs there with
  // console.info. Send all console output to stderr instead.
  console.log = console.info = console.debug = console.error;

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Anylist MCP Server running on stdio");
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
