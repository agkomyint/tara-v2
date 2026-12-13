import { pgSchema, text, timestamp } from "drizzle-orm/pg-core";

// Every ARGUS table lives in the `argus` schema of Tara's database; Tara's own `core.*` and sign-in tables are never touched.
export const argus = pgSchema("argus");

// A Tara member as ARGUS knows them: the id is their Tara account id; name, email and picture are copied from
// Tara's sign-in on each visit. Tara signs people in; ARGUS keeps no passwords, sessions or keys of its own.
export const user = argus.table("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  image: text("image"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});
