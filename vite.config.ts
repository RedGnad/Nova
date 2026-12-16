import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: "web",
  plugins: [react()],
  build: {
    outDir: "../dist",
    emptyOutDir: true,
    // The page at `/`. The first version's page, `web/first`, is no longer built.
    rolldownOptions: { input: { main: "web/index.html" } },
  },
  // While working on the page: the relay and the settler come from `npm start` in another terminal.
  server: { port: 4301, proxy: { "/api": "http://localhost:4300" } },
});
