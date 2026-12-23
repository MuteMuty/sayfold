// The page an unknown address gets (wrangler.jsonc: "404-page"), built in its own pass after the app
// (package.json "build"), so the app's bundle and its stylesheet order stay as they are.
import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { csp } from "./vite.csp.ts";
export default defineConfig({
  publicDir: false,
  // The same policy as a meta tag; the app's build already wrote dist/_headers, which covers this page too.
  plugins: [csp({ headers: false })],
  build: {
    target: "es2022", outDir: "dist", emptyOutDir: false,
    rollupOptions: { input: fileURLToPath(new URL("404.html", import.meta.url)) },
  },
});
