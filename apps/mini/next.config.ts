import { join } from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Same standalone layout as web/hq so deploy/web.Dockerfile works with APP=mini.
  ...(process.env.NEXT_STANDALONE ? { output: "standalone" as const, outputFileTracingRoot: join(import.meta.dirname, "../..") } : {}),
  /** The core answers on this app's own address, so only this one route is proxied. Everything else is static. */
  async rewrites() {
    const core = process.env.CORE_URL ?? "http://127.0.0.1:4870";
    return [{ source: "/api/core-health", destination: `${core}/health` }];
  },
};

export default nextConfig;
