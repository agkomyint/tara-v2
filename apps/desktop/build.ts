import { cp, rm } from "node:fs/promises";

// The API address is fixed when the app is built, and must also be listed in tauri.conf.json (connect-src).
const api = process.env.TARA_API_URL ?? "http://127.0.0.1:4871";

await rm("dist", { recursive: true, force: true });
const result = await Bun.build({
  entrypoints: ["src/main.tsx"],
  outdir: "dist",
  minify: true,
  define: { __API_URL__: JSON.stringify(api), "process.env.NODE_ENV": JSON.stringify("production") },
});
if (!result.success) throw new AggregateError(result.logs, "Build failed");
await cp("src/index.html", "dist/index.html");
await cp("src/style.css", "dist/style.css");
