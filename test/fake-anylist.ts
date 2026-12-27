import AnyList from "anylist";
import { vi } from "vitest";

// The parts of the SDK that src/anylist.d.ts doesn't declare.
interface SdkInternals {
  client: { post: typeof post };
  protobuf: Record<string, any>;
}

const { protobuf } = new AnyList({
  email: "",
  password: "",
  credentialsFile: null,
}) as unknown as SdkInternals;

const userData = new protobuf.PBUserDataResponse({
  recipeDataResponse: {
    recipeDataId: "recipe-data-1",
    recipes: [
      {
        identifier: "recipe-1",
        name: "Pancakes",
        ingredients: [
          { name: "flour", quantity: "2 cups", rawIngredient: "2 cups flour" },
        ],
        preparationSteps: ["Mix", "Fry"],
        prepTime: 5,
        cookTime: 10,
        servings: "4",
      },
      {
        identifier: "recipe-2",
        name: "Omelette",
        ingredients: [{ name: "eggs", rawIngredient: "3 eggs" }],
      },
    ],
  },
  mealPlanningCalendarResponse: {
    calendarId: "calendar-1",
    labels: [
      { identifier: "label-breakfast", name: "Breakfast" },
      { identifier: "label-dinner", name: "Dinner" },
    ],
    // Deliberately not in date order.
    events: [
      { identifier: "event-3", date: "2026-01-08", title: "Too late" },
      { identifier: "event-2", date: "2026-01-06", title: "Leftovers" },
      {
        identifier: "event-1",
        date: "2026-01-05",
        title: "Pancake day",
        recipeId: "recipe-1",
        labelId: "label-breakfast",
      },
    ],
  },
}).toBuffer();

/** Decoded write operations, in the order the SDK sent them. */
export let writes: any[] = [];
let failingPath: string | undefined;

/** Makes every later request to `path` fail. */
export function failRequestsTo(path: string) {
  failingPath = path;
}

const operationLists: Record<string, string> = {
  "data/user-recipe-data/update": "PBRecipeOperationList",
  "data/meal-planning-calendar/update": "PBCalendarOperationList",
};

async function post(path: string, options?: { body: any }) {
  if (path === failingPath) throw new Error("AnyList is down");
  if (path === "data/user-data/get") return { body: userData };

  const listType = operationLists[path];
  if (!listType) throw new Error(`Unexpected request in test: ${path}`);

  // The SDK posts a multipart form with a single protobuf `operations` field.
  const form = options!.body;
  const body: Buffer = form.getBuffer();
  const start = body.indexOf("\r\n\r\n") + 4;
  const end = body.lastIndexOf(`\r\n--${form.getBoundary()}`);
  const list = protobuf[listType].decode(body.subarray(start, end));
  writes.push(...list.operations);
  return { body: Buffer.alloc(0) };
}

/**
 * Replaces the SDK's login, which would read ~/.anylist_credentials and call
 * the network, with one that swaps in the fake HTTP `post` above. Everything
 * else in the SDK runs unmodified.
 */
export function installFakeAnyList() {
  writes = [];
  failingPath = undefined;
  return vi
    .spyOn(AnyList.prototype, "login")
    .mockImplementation(async function (this: unknown) {
      (this as SdkInternals).client = { post };
    });
}
