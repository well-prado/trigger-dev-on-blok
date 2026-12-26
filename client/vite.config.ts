import { blokInertia } from "@blokjs/inertia-client/vite";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The build goes to the project's public/, where `blokctl dev` and `blokctl serve` read it. In
// dev the plugin tells the server's HTML shell to load the app from this Vite (hot reload).
// With src/ssr.tsx, `bun run build` also bundles it, packages included, into
// ../.blok/build/ssr/ssr.js, which `blokctl serve` runs with bun on 127.0.0.1.
export default defineConfig(({ isSsrBuild }) => ({
  plugins: [
    react(),
    tailwindcss(),
    ...blokInertia({
      pages: { path: "src/pages", extension: [".tsx"] },
      ssr: { host: "127.0.0.1" },
    }),
  ],
  resolve: {
    alias: [
      { find: "~", replacement: new URL("./src/dashboard", import.meta.url).pathname },
      { find: /^(assert|util)$/, replacement: new URL("./src/node/$1.cjs", import.meta.url).pathname },
    ],
  },
  // The original's highlighter keeps Prism on `global`.
  define: { global: "globalThis" },
  // The page is the server's, not Vite's: fonts and images need Vite's own address.
  server: { origin: "http://localhost:5173" },
  build: isSsrBuild
    ? { outDir: "../.blok/build/ssr", emptyOutDir: true }
    : { outDir: "../public", emptyOutDir: false },
  ssr: isSsrBuild ? { noExternal: true } : undefined,
}));
