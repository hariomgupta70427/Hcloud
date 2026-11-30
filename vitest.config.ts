import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react-swc";
import path from "path";

export default defineConfig({
  plugins: [react()],
  // The build stamp the app prints in Settings (see vite.config.ts `define`):
  // tests render the same components, so they need the same constants.
  define: {
    __BUILD_SHA__: JSON.stringify('test'),
    __BUILD_TIME__: JSON.stringify(new Date(0).toISOString()),
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
  },
  resolve: {
    alias: [
      { find: "@", replacement: path.resolve(__dirname, "./src") },
      // Stage C: @hcloud/core/* -> packages/core/src (same as vite.config.ts).
      {
        find: /^@hcloud\/core\/(.+)$/,
        replacement: path.resolve(__dirname, "./packages/core/src") + "/$1.ts",
      },
    ],
  },
});
