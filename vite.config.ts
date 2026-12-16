import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: "web",
  plugins: [react()],
  build: {
    outDir: "../dist",
    emptyOutDir: true,
    // The first version's page at `/`, the second version's at `/next/` until it replaces it.
    rolldownOptions: { input: { main: "web/index.html", next: "web/next/index.html" } },
  },
  // While working on the page: the relay and the settler come from `npm start` in another terminal.
  server: { port: 4301, proxy: { "/api": "http://localhost:4300" } },
});
