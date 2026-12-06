import { join } from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Docker images (deploy/web.Dockerfile) run the standalone server; traced from the repository root, so the SDK comes along.
  ...(process.env.NEXT_STANDALONE ? { output: "standalone" as const, outputFileTracingRoot: join(import.meta.dirname, "../..") } : {}),
  turbopack: {
    rules: {
      "*.css": { condition: { not: "foreign" }, loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
  /** Both answer on HQ's own address, so its cookie stays on this host. The core's HQ port is private. */
  async rewrites() {
    const api = process.env.API_URL ?? "http://127.0.0.1:4871";
    const core = process.env.CORE_HQ_URL ?? "http://127.0.0.1:4872";
    return [
      { source: "/api/hq-auth/:path*", destination: `${api}/api/hq-auth/:path*` },
      { source: "/hq/:path*", destination: `${core}/hq/:path*` },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          // The invite token is in the address fragment; no referrer is sent anywhere.
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          {
            key: "Content-Security-Policy",
            // Next needs inline scripts to start, and eval while developing. Nothing is loaded from elsewhere.
            value: `default-src 'self'; script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`,
          },
        ],
      },
    ];
  },
};

export default nextConfig;
