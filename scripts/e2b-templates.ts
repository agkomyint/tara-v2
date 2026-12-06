/**
 * Builds the E2B templates for the medium and large machine sizes (`crates/sandboxes`, `SIZES`). E2B fixes CPU and
 * memory when a template is built, so each size is its own template on the base image. Run once per E2B account:
 *
 *   bunx --bun -p e2b@^2.3 bun scripts/e2b-templates.ts
 *
 * with E2B_API_KEY set. Then put the names it prints in services/core/.env.local as E2B_TEMPLATE_MEDIUM and
 * E2B_TEMPLATE_LARGE. Small uses E2B's own `base`. Building costs nothing; machines started from them do.
 */
import { Template, defaultBuildLogger } from "e2b";

const SIZES = [
  { name: "tara-medium", cpuCount: 4, memoryMB: 4096, env: "E2B_TEMPLATE_MEDIUM" },
  { name: "tara-large", cpuCount: 8, memoryMB: 8192, env: "E2B_TEMPLATE_LARGE" },
];

if (!process.env.E2B_API_KEY) throw new Error("Set E2B_API_KEY first.");
const template = Template().fromBaseImage();
for (const size of SIZES) {
  const built = await Template.build(template, size.name, { cpuCount: size.cpuCount, memoryMB: size.memoryMB, onBuildLogs: defaultBuildLogger() });
  console.log(`${size.env}=${built.name}`);
}
