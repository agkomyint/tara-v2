import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

// Applies ARGUS's migrations (the `argus` schema). Run by `bun run db:migrate` and before each deploy serves.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const sql = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
await migrate(drizzle(sql), { migrationsFolder: new URL("../../drizzle", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"), migrationsSchema: "argus" });
await sql.end();
console.log("argus: migrations applied");
