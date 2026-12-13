import { defineConfig } from "drizzle-kit";

// ARGUS's tables live in the `argus` schema of Tara's database. `bun run db:migrate` (repo root) applies them.
export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  schemaFilter: ["argus"],
  migrations: { schema: "argus", table: "__drizzle_migrations" },
  dbCredentials: { url: process.env.DATABASE_URL ?? "" },
});
