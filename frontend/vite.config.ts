/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import wails from "@wailsio/runtime/plugins/vite";

// https://vite.dev/config/
export default defineConfig({
  server: {
    host: "127.0.0.1",
    port: Number(process.env.WAILS_VITE_PORT) || 9245,
    strictPort: true,
  },
  plugins: [react(), wails("./src/bindings")],
  test: {
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    css: false,
    restoreMocks: true,
    // Interaction tests (user-event on MUI in jsdom) take 1-3 s alone; with one worker per
    // file on every core the default 5 s is too tight and makes the suite flaky.
    testTimeout: 15_000,
    // @wailsio/runtime (drag.js) polls with a 50 ms window.setInterval started at
    // import time; when a test file ends before the first tick, the tick runs
    // after the jsdom teardown and throws "window is not defined". Only that
    // error is ignored: every other unhandled error still fails the run.
    onUnhandledError(error) {
      const stack = String((error as { stack?: unknown }).stack ?? "");
      if (
        /window is not defined/.test(String(error.message)) &&
        stack.includes("@wailsio/runtime")
      ) {
        return false;
      }
    },
  },
});
