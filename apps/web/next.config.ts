import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // A slow model must not be cut off by the pass-through. Next's default is 30 seconds; the core gives up at 180.
  experimental: { proxyTimeout: 180_000 },
  turbopack: {
    rules: {
      "*.css": {
        condition: { not: "foreign" },
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  /** The core and the auth service answer on the website's own address, so sign-in cookies stay first-party. Admin routes stay off it. */
  async rewrites() {
    const api = process.env.API_URL ?? "http://127.0.0.1:4871";
    const core = process.env.CORE_URL ?? "http://127.0.0.1:4870";
    return [
      { source: "/api/auth/:path*", destination: `${api}/api/auth/:path*` },
      { source: "/v1/:path(models|wallet|keys|chat/completions|embeddings|rerank|images|audio/speech|search)", destination: `${core}/v1/:path` },
      { source: "/v1/keys/:id", destination: `${core}/v1/keys/:id` },
      { source: "/v1/chats", destination: `${core}/v1/chats` },
      { source: "/v1/chats/:path*", destination: `${core}/v1/chats/:path*` },
      { source: "/v1/turns/:path*", destination: `${core}/v1/turns/:path*` },
      { source: "/v1/artifacts", destination: `${core}/v1/artifacts` },
      { source: "/v1/artifacts/:path*", destination: `${core}/v1/artifacts/:path*` },
      { source: "/v1/sandboxes", destination: `${core}/v1/sandboxes` },
      { source: "/v1/sandboxes/:path*", destination: `${core}/v1/sandboxes/:path*` },
      { source: "/v1/live", destination: `${core}/v1/live` },
      { source: "/v1/apps", destination: `${core}/v1/apps` },
      { source: "/v1/apps/:path*", destination: `${core}/v1/apps/:path*` },
      { source: "/v1/spaces", destination: `${core}/v1/spaces` },
      { source: "/v1/spaces/:path*", destination: `${core}/v1/spaces/:path*` },
      { source: "/v1/:path((?!admin).*)", destination: `${api}/v1/:path` },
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
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=()" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
        ],
      },
    ];
  },
  // The SDK is shipped as TypeScript source.
  transpilePackages: ["@tara/sdk"],
};

export default nextConfig;
