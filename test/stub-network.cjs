// Preloaded (`node --require`) into the server process under test. Replaces the
// SDK's HTTP client so nothing reaches the network, while the SDK's own login,
// decoding and Recipe/Ingredient code runs unmodified. Requests are appended to
// $STUB_REQUEST_LOG, one JSON object per line.
const fs = require("node:fs");
const { createRequire } = require("node:module");

const AnyList = require("anylist");
const got = createRequire(require.resolve("anylist"))("got");

const { protobuf } = new AnyList({
  email: "",
  password: "",
  credentialsFile: null,
});

const userData = new protobuf.PBUserDataResponse({
  shoppingListsResponse: {},
  recipeDataResponse: {
    recipeDataId: "recipe-data-1",
    recipes: [
      {
        identifier: "recipe-1",
        name: "Pancakes",
        ingredients: [{ name: "flour", rawIngredient: "flour" }],
        preparationSteps: ["Mix", "Fry"],
      },
    ],
  },
  mealPlanningCalendarResponse: { calendarId: "calendar-1" },
}).toBuffer();

// The SDK posts a multipart form with a single protobuf `operations` field.
function decodeOperations(form) {
  const body = form.getBuffer();
  const start = body.indexOf("\r\n\r\n") + 4;
  const end = body.lastIndexOf(`\r\n--${form.getBoundary()}`);
  return protobuf.PBRecipeOperationList.decode(
    body.subarray(start, end)
  ).operations.map((op) => ({
    handlerId: op.metadata.handlerId,
    recipeId: op.recipe.identifier,
    ingredients: op.recipe.ingredients.map((i) => ({
      name: i.name,
      quantity: i.quantity,
      note: i.note,
      rawIngredient: i.rawIngredient,
    })),
  }));
}

function record(request) {
  fs.appendFileSync(
    process.env.STUB_REQUEST_LOG,
    JSON.stringify(request) + "\n"
  );
}

function post(path, options) {
  switch (path) {
    case "auth/token":
      record({ path });
      return {
        json: async () => ({ access_token: "access", refresh_token: "refresh" }),
      };
    case "data/user-data/get":
      record({ path });
      return Promise.resolve({ body: userData });
    case "data/user-recipe-data/update":
      record({ path, operations: decodeOperations(options.body) });
      return Promise.resolve({ body: Buffer.alloc(0) });
    default:
      throw new Error(`Unexpected request in test: ${path}`);
  }
}

const client = { post, extend: () => client };
got.extend = () => client;
