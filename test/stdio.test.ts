import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test } from "vitest";

const SERVER = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const STUB = fileURLToPath(new URL("./stub-network.cjs", import.meta.url));

let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "anylist-mcp-test-"));
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

// Runs the built server, makes one tool call as the first call of the session,
// and returns everything the process wrote.
async function callTool(name: string, args: Record<string, unknown>) {
  const credentialsFile = join(home, "credentials");
  const requestLog = join(home, "requests.jsonl");

  const child = spawn(process.execPath, ["--require", STUB, SERVER], {
    cwd: home,
    // Built from scratch, not from process.env, so that a developer's real
    // home directory and ANYLIST_* variables are never used.
    env: {
      HOME: home,
      USERPROFILE: home,
      ANYLIST_EMAIL: "test@example.com",
      ANYLIST_PASSWORD: "test-password",
      ANYLIST_CREDENTIALS_FILE: credentialsFile,
      STUB_REQUEST_LOG: requestLog,
    },
  });

  let stdout = "";
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));

  const send = (message: object) =>
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");

  const closed = new Promise<void>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", () => resolve());
  });
  const responded = new Promise<void>((resolve) => {
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      stdout += chunk;
      if (/"id":2\b.*\n/.test(stdout)) resolve();
    });
  });

  try {
    send({
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "test", version: "0.0.0" },
      },
    });
    send({ method: "notifications/initialized" });
    send({ id: 2, method: "tools/call", params: { name, arguments: args } });
    await Promise.race([responded, closed]);
  } finally {
    child.kill();
    await closed;
  }

  const requests = existsSync(requestLog)
    ? readFileSync(requestLog, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
    : [];

  return {
    stdoutLines: stdout.split("\n").filter(Boolean),
    stderr,
    requests,
    credentialsFile,
  };
}

function parseJsonRpc(line: string) {
  try {
    const message = JSON.parse(line);
    return message?.jsonrpc === "2.0" ? message : undefined;
  } catch {
    return undefined;
  }
}

test("update_recipe replaces ingredients with a single save", async () => {
  const { stdoutLines, requests } = await callTool("update_recipe", {
    recipe: "Pancakes",
    ingredients: [
      { name: "buckwheat flour", quantity: "2 cups", note: "sifted" },
      { name: "eggs" },
    ],
  });

  const { result } = stdoutLines.map(parseJsonRpc).find((m) => m?.id === 2);
  expect(result.isError, result.content[0].text).toBeFalsy();
  expect(JSON.parse(result.content[0].text).recipe.ingredients).toEqual([
    {
      name: "buckwheat flour",
      quantity: "2 cups",
      note: "sifted",
      raw: "2 cups buckwheat flour",
    },
    { name: "eggs", raw: "eggs" },
  ]);

  const saves = requests.filter(
    (r) => r.path === "data/user-recipe-data/update"
  );
  expect(saves).toHaveLength(1);
  expect(saves[0].operations).toEqual([
    {
      handlerId: "save-recipe",
      recipeId: "recipe-1",
      ingredients: [
        {
          name: "buckwheat flour",
          quantity: "2 cups",
          note: "sifted",
          rawIngredient: "2 cups buckwheat flour",
        },
        { name: "eggs", quantity: null, note: null, rawIngredient: "eggs" },
      ],
    },
  ]);
});

test("a first login writes only JSON-RPC to stdout and logs to stderr", async () => {
  const { stdoutLines, stderr, requests, credentialsFile } = await callTool(
    "list_recipes",
    {}
  );

  // The login really ran, and saved its credentials in the temporary home.
  expect(requests.map((r) => r.path)).toContain("auth/token");
  expect(existsSync(credentialsFile)).toBe(true);

  expect(stdoutLines.filter((line) => !parseJsonRpc(line))).toEqual([]);
  expect(stdoutLines).toHaveLength(2);

  expect(stderr).toContain("Credentials file does not exist");
  expect(stderr).toContain("No saved clientId found");
  expect(stderr).toContain("No saved tokens found");
});
