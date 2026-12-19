import { defineConfig } from "vitest/config";

// Eigene Konfiguration: vite.config.ts setzt root auf web/, die Tests liegen aber unter test/.
export default defineConfig({
  test: {
    root: ".",
    include: ["test/**/*.test.ts"],
    environment: "node",
    disableConsoleIntercept: true,
  },
});
