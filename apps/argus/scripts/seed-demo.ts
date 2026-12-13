import { eq } from "drizzle-orm";
import { db } from "../src/db";
import * as schema from "../src/db/schema";
import { DEMO_USERS } from "../src/demo-users";

// Local sample data only. Inside Taraspace a member's row is made on their first visit (src/lib/tara.ts), with their
// Tara account id; these stand-ins use made-up ids.
for (const u of DEMO_USERS) {
  let [row] = await db.select().from(schema.user).where(eq(schema.user.email, u.email));
  if (!row) {
    [row] = await db.insert(schema.user).values({ id: `demo-${u.email.split("@")[0]}`, name: u.name, email: u.email }).returning();
    console.log("created", u.email);
  }
  const existing = await db.select().from(schema.projects).where(eq(schema.projects.userId, row.id));
  if (existing.length === 0) {
    await db.insert(schema.projects).values({ userId: row.id, ...u.project });
    console.log("project", u.project.name);
  }
}
process.exit(0);
