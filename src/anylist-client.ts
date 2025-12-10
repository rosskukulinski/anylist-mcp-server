import AnyList from "anylist";

// Types for the anylist SDK (not officially typed)
export interface Ingredient {
  rawIngredient?: string;
  name?: string;
  quantity?: string;
  note?: string;
}

export interface Recipe {
  identifier: string;
  timestamp: number;
  name: string;
  note?: string;
  sourceName?: string;
  sourceUrl?: string;
  ingredients: Ingredient[];
  preparationSteps: string[];
  photoIds: string[];
  photoUrls: string[];
  scaleFactor?: number;
  rating?: number;
  creationTimestamp?: string;
  nutritionalInfo?: string;
  cookTime?: number;
  prepTime?: number;
  servings?: string;
  save(): Promise<void>;
  delete(): Promise<void>;
}

export interface RecipeCollection {
  identifier: string;
  timestamp: number;
  name: string;
  recipeIds: string[];
  save(): Promise<void>;
  delete(): Promise<void>;
  addRecipe(recipeId: string): Promise<void>;
  removeRecipe(recipeId: string): Promise<void>;
}

export interface MealPlanningLabel {
  identifier: string;
  calendarId: string;
  hexColor: string;
  logicalTimestamp: number;
  name: string;
  sortIndex: number;
}

export interface MealPlanningEvent {
  identifier: string;
  date: Date;
  details?: string;
  labelId?: string;
  label?: MealPlanningLabel;
  logicalTimestamp?: number;
  orderAddedSortIndex?: number;
  recipeId?: string;
  recipe?: Recipe;
  recipeScaleFactor?: number;
  title?: string;
  save(): Promise<void>;
  delete(): Promise<void>;
}

export interface AnyListClient {
  login(connectWebSocket?: boolean): Promise<void>;
  teardown(): void;
  getRecipes(refreshCache?: boolean): Promise<Recipe[]>;
  createRecipe(recipe: Partial<Recipe>): Promise<Recipe>;
  getMealPlanningCalendarEvents(refreshCache?: boolean): Promise<MealPlanningEvent[]>;
  createEvent(event: Partial<MealPlanningEvent>): Promise<MealPlanningEvent>;
  createRecipeCollection(collection: Partial<RecipeCollection>): RecipeCollection;
  recipes: Recipe[];
  mealPlanningCalendarEvents: MealPlanningEvent[];
  mealPlanningCalendarEventLabels: MealPlanningLabel[];
}

let clientInstance: AnyListClient | null = null;
let isLoggedIn = false;

export async function getClient(): Promise<AnyListClient> {
  if (clientInstance && isLoggedIn) {
    return clientInstance;
  }

  const email = process.env.ANYLIST_EMAIL;
  const password = process.env.ANYLIST_PASSWORD;

  if (!email || !password) {
    throw new Error(
      "ANYLIST_EMAIL and ANYLIST_PASSWORD environment variables are required"
    );
  }

  const credentialsFile = process.env.ANYLIST_CREDENTIALS_FILE || undefined;

  clientInstance = new AnyList({
    email,
    password,
    credentialsFile,
  }) as unknown as AnyListClient;

  // Login without WebSocket for MCP server (we don't need real-time updates)
  await clientInstance.login(false);
  isLoggedIn = true;

  return clientInstance;
}

export function formatRecipeSummary(recipe: Recipe): object {
  return {
    id: recipe.identifier,
    name: recipe.name,
    prepTime: recipe.prepTime ? `${recipe.prepTime} min` : undefined,
    cookTime: recipe.cookTime ? `${recipe.cookTime} min` : undefined,
    servings: recipe.servings,
    rating: recipe.rating,
    source: recipe.sourceName,
  };
}

export function formatRecipeDetails(recipe: Recipe): object {
  return {
    id: recipe.identifier,
    name: recipe.name,
    note: recipe.note,
    ingredients: recipe.ingredients.map((i) => ({
      name: i.name,
      quantity: i.quantity,
      note: i.note,
      raw: i.rawIngredient,
    })),
    preparationSteps: recipe.preparationSteps,
    prepTime: recipe.prepTime ? `${recipe.prepTime} min` : undefined,
    cookTime: recipe.cookTime ? `${recipe.cookTime} min` : undefined,
    totalTime:
      recipe.prepTime || recipe.cookTime
        ? `${(recipe.prepTime || 0) + (recipe.cookTime || 0)} min`
        : undefined,
    servings: recipe.servings,
    rating: recipe.rating,
    source: recipe.sourceName,
    sourceUrl: recipe.sourceUrl,
    nutritionalInfo: recipe.nutritionalInfo,
  };
}

export function formatMealEvent(event: MealPlanningEvent): object {
  return {
    id: event.identifier,
    date: event.date instanceof Date ? event.date.toISOString().split("T")[0] : event.date,
    title: event.title,
    details: event.details,
    mealType: event.label?.name,
    recipe: event.recipe
      ? {
          id: event.recipe.identifier,
          name: event.recipe.name,
        }
      : undefined,
  };
}

export function formatCollection(
  collection: RecipeCollection,
  recipes: Recipe[]
): object {
  const collectionRecipes = recipes.filter((r) =>
    collection.recipeIds.includes(r.identifier)
  );
  return {
    id: collection.identifier,
    name: collection.name,
    recipeCount: collection.recipeIds.length,
    recipes: collectionRecipes.map((r) => ({
      id: r.identifier,
      name: r.name,
    })),
  };
}
