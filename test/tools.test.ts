import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { failRequestsTo, installFakeAnyList, writes } from "./fake-anylist.js";

let client: Client;
let login: ReturnType<typeof installFakeAnyList>;

beforeEach(async () => {
  vi.stubEnv("ANYLIST_EMAIL", "test@example.com");
  vi.stubEnv("ANYLIST_PASSWORD", "test-password");
  vi.stubEnv("ANYLIST_CREDENTIALS_FILE", "");
  login = installFakeAnyList();

  // The login and the collection cache are module state: start each test fresh.
  vi.resetModules();
  const { server } = await import("../src/server.js");
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  client = new Client({ name: "test", version: "0.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
});

afterEach(async () => {
  await client.close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args });
  const [{ text }] = result.content as { text: string }[];
  return { text, isError: result.isError ?? false };
}

async function callOk(name: string, args?: Record<string, unknown>) {
  const { text, isError } = await call(name, args);
  expect(isError, text).toBe(false);
  return JSON.parse(text);
}

const names = (items: { name: string }[]) => items.map((i) => i.name);

test("registers exactly the documented tools", async () => {
  const { tools } = await client.listTools();
  expect(names(tools).sort()).toEqual([
    "add_recipe_to_collection",
    "create_meal_plan",
    "create_recipe",
    "create_recipe_collection",
    "delete_recipe",
    "delete_recipe_collection",
    "get_meal_plan",
    "get_recipe",
    "list_recipe_collections",
    "list_recipes",
    "remove_recipe_from_collection",
    "search_recipes",
    "update_recipe",
  ]);
});

describe("recipes", () => {
  test("list_recipes returns every recipe and logs in only once", async () => {
    const result = await callOk("list_recipes");
    expect(result.count).toBe(2);
    expect(names(result.recipes)).toEqual(["Pancakes", "Omelette"]);

    await callOk("list_recipes");
    expect(login).toHaveBeenCalledTimes(1);
  });

  test("list_recipes filters by collection", async () => {
    await callOk("create_recipe_collection", { name: "Brunch" });
    await callOk("add_recipe_to_collection", {
      recipe: "Omelette",
      collection: "Brunch",
    });
    const result = await callOk("list_recipes", { collection_name: "brunch" });
    expect(names(result.recipes)).toEqual(["Omelette"]);
  });

  test.each(["pancakes", "recipe-1"])("get_recipe finds %s", async (recipe) => {
    expect(await callOk("get_recipe", { recipe })).toMatchObject({
      id: "recipe-1",
      name: "Pancakes",
      ingredients: [{ name: "flour", quantity: "2 cups", raw: "2 cups flour" }],
      preparationSteps: ["Mix", "Fry"],
      totalTime: "15 min",
    });
  });

  test.each([
    ["name", "PANCAKE", ["Pancakes"]],
    ["ingredient", "egg", ["Omelette"]],
    ["nothing", "tofu", []],
  ])("search_recipes matches by %s", async (_, query, expected) => {
    const result = await callOk("search_recipes", { query });
    expect(names(result.recipes)).toEqual(expected);
  });

  test("create_recipe saves the new recipe", async () => {
    const result = await callOk("create_recipe", {
      name: "Toast",
      ingredients: [{ name: "bread", quantity: "2 slices" }, { name: "butter" }],
      preparation_steps: ["Toast it"],
      prep_time: 1,
      rating: 5,
    });
    expect(result.recipe).toMatchObject({ name: "Toast", prepTime: "1 min" });

    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      metadata: { handlerId: "save-recipe" },
      recipeDataId: "recipe-data-1",
      recipe: {
        identifier: result.recipe.id,
        name: "Toast",
        ingredients: [
          { name: "bread", rawIngredient: "2 slices bread" },
          { name: "butter", rawIngredient: "butter" },
        ],
        preparationSteps: ["Toast it"],
        rating: 5,
      },
    });
  });

  test("update_recipe changes only the given fields", async () => {
    await callOk("update_recipe", {
      recipe: "Pancakes",
      name: "Crêpes",
      cook_time: 20,
      preparation_steps: ["Whisk"],
    });
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      metadata: { handlerId: "save-recipe" },
      recipe: {
        identifier: "recipe-1",
        name: "Crêpes",
        cookTime: 20,
        preparationSteps: ["Whisk"],
        prepTime: 5,
        servings: "4",
        ingredients: [{ name: "flour" }],
      },
    });
  });

  test("update_recipe replaces the ingredients", async () => {
    await callOk("update_recipe", {
      recipe: "Pancakes",
      ingredients: [{ name: "oats", quantity: "1 cup" }, { name: "eggs" }],
    });
    expect(writes).toHaveLength(1);
    expect(writes[0].recipe).toMatchObject({
      identifier: "recipe-1",
      ingredients: [
        { name: "oats", quantity: "1 cup", rawIngredient: "1 cup oats" },
        { name: "eggs", rawIngredient: "eggs" },
      ],
    });
  });

  test("delete_recipe removes the recipe", async () => {
    await callOk("delete_recipe", { recipe: "Omelette" });
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      metadata: { handlerId: "remove-recipe" },
      recipe: { identifier: "recipe-2" },
    });
  });
});

test("collections can be created, filled, emptied and deleted", async () => {
  const { collection } = await callOk("create_recipe_collection", {
    name: "Brunch",
  });
  const target = { recipe: "Pancakes", collection: "Brunch" };

  await callOk("add_recipe_to_collection", target);
  expect(await callOk("list_recipe_collections")).toEqual({
    count: 1,
    collections: [
      {
        id: collection.id,
        name: "Brunch",
        recipeCount: 1,
        recipes: [{ id: "recipe-1", name: "Pancakes" }],
      },
    ],
  });

  await callOk("remove_recipe_from_collection", target);
  const { collections } = await callOk("list_recipe_collections");
  expect(collections[0].recipes).toEqual([]);

  await callOk("delete_recipe_collection", { collection: collection.id });
  expect((await callOk("list_recipe_collections")).count).toBe(0);

  expect(writes.map((op) => op.metadata.handlerId)).toEqual([
    "new-recipe-collection",
    "add-recipes-to-collection",
    "remove-recipes-from-collection",
    "remove-recipe-collection",
  ]);
  for (const op of writes) {
    expect(op.recipeCollection.identifier).toBe(collection.id);
  }
  expect(writes[1].recipeCollection.recipeIds).toEqual(["recipe-1"]);
});

describe("meal plans", () => {
  test("create_meal_plan saves a labelled event", async () => {
    const { event } = await callOk("create_meal_plan", {
      recipe: "Omelette",
      date: "2026-01-07",
      meal_type: "dinner",
      details: "Use the good eggs",
    });
    expect(event).toMatchObject({ date: "2026-01-07", title: "Omelette" });

    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      metadata: { handlerId: "new-event" },
      calendarId: "calendar-1",
      updatedEvent: {
        date: "2026-01-07",
        title: "Omelette",
        details: "Use the good eggs",
        recipeId: "recipe-2",
        labelId: "label-dinner",
      },
    });
  });

  test("get_meal_plan returns the meals in range, sorted by date", async () => {
    const result = await callOk("get_meal_plan", {
      start_date: "2026-01-05",
      end_date: "2026-01-06",
    });
    expect(result.count).toBe(2);
    expect(result.meals).toMatchObject([
      {
        date: "2026-01-05",
        mealType: "Breakfast",
        recipe: { id: "recipe-1", name: "Pancakes" },
      },
      { date: "2026-01-06", title: "Leftovers" },
    ]);
  });
});

describe("failures", () => {
  test.each([
    ["get_recipe", { recipe: "Nope" }, 'Recipe "Nope" not found'],
    ["update_recipe", { recipe: "Nope" }, 'Recipe "Nope" not found'],
    ["delete_recipe", { recipe: "Nope" }, 'Recipe "Nope" not found'],
    ["list_recipes", { collection_name: "Nope" }, 'Collection "Nope" not found'],
    [
      "add_recipe_to_collection",
      { recipe: "Pancakes", collection: "Nope" },
      'Collection "Nope" not found',
    ],
    [
      "remove_recipe_from_collection",
      { recipe: "Pancakes", collection: "Nope" },
      'Collection "Nope" not found',
    ],
    [
      "delete_recipe_collection",
      { collection: "Nope" },
      'Collection "Nope" not found',
    ],
    [
      "create_meal_plan",
      { recipe: "Nope", date: "2026-01-05" },
      'Recipe "Nope" not found',
    ],
  ])("%s reports a missing item without writing", async (tool, args, text) => {
    expect((await call(tool, args)).text).toBe(text);
    expect(writes).toEqual([]);
  });

  const recipeUpdate = "data/user-recipe-data/update";
  test.each([
    ["list_recipes", {}, "data/user-data/get"],
    ["update_recipe", { recipe: "Pancakes", rating: 3 }, recipeUpdate],
    ["create_recipe_collection", { name: "Brunch" }, recipeUpdate],
    [
      "create_meal_plan",
      { recipe: "Pancakes", date: "2026-01-05" },
      "data/meal-planning-calendar/update",
    ],
  ])("%s reports an SDK error", async (tool, args, path) => {
    failRequestsTo(path);
    const { text, isError } = await call(tool, args);
    expect(isError).toBe(true);
    expect(text).toMatch(/^Error .*: AnyList is down$/);
  });

  test("missing credentials are reported without logging in", async () => {
    vi.stubEnv("ANYLIST_PASSWORD", "");
    const { text, isError } = await call("list_recipes");
    expect(isError).toBe(true);
    expect(text).toContain("ANYLIST_EMAIL and ANYLIST_PASSWORD");
    expect(login).not.toHaveBeenCalled();
  });
});
