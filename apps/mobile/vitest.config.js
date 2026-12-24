import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const src = (folder) => fileURLToPath(new URL(`./src/${folder}`, import.meta.url));

// Only files without React Native imports can be tested here
export default defineConfig({
  resolve: { alias: { "@db": src("db"), "@lib": src("lib"), "@utils": src("utils"), "@screens": src("screens") } },
  test: { environment: "node", include: ["__tests__/**/*.test.js"] },
});
