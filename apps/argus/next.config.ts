import { join } from "node:path";
import type { NextConfig } from "next";
import pkg from "./package.json";

const nextConfig: NextConfig = {
  // Served inside Taraspace at /argus (the web app forwards it here), so Tara's sign-in cookie reaches it.
  basePath: "/argus",
  // The Docker image (deploy/argus.Dockerfile) runs the standalone server, traced from the repository root.
  ...(process.env.NEXT_STANDALONE ? { output: "standalone" as const, outputFileTracingRoot: join(import.meta.dirname, "../..") } : {}),
  // Shown in the workspace sidebar. `bun run release` bumps package.json, so this follows each release.
  env: { APP_VERSION: pkg.version },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
