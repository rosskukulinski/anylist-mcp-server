declare module "anylist" {
  interface AnyListOptions {
    email: string;
    password: string;
    credentialsFile?: string | null;
  }

  class AnyList {
    constructor(options: AnyListOptions);
    login(connectWebSocket?: boolean): Promise<void>;
    teardown(): void;
    getLists(refreshCache?: boolean): Promise<unknown[]>;
    getListByName(name: string): unknown;
    getListById(identifier: string): unknown;
    getRecipes(refreshCache?: boolean): Promise<unknown[]>;
    createRecipe(recipe: Record<string, unknown>): Promise<unknown>;
    createRecipeCollection(collection: Record<string, unknown>): unknown;
    getMealPlanningCalendarEvents(refreshCache?: boolean): Promise<unknown[]>;
    createEvent(event: Record<string, unknown>): Promise<unknown>;
    createItem(item: Record<string, unknown>): unknown;
    lists: unknown[];
    recipes: unknown[];
    mealPlanningCalendarEvents: unknown[];
    mealPlanningCalendarEventLabels: unknown[];
    recipeDataId: string | null;
    calendarId: string | null;
  }

  export = AnyList;
}
