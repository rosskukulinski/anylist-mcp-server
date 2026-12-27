import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    coverage: {
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.d.ts"],
      // The second copy is what CI puts in the job summary.
      reporter: ["text", ["text", { file: "coverage.txt" }]],
    },
  },
});
