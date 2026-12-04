import { createTaraArtifacts } from "@tara/sdk";

import { authorization } from "@/lib/core";

/** The website calls its own address; `next.config.ts` passes it on to the core. */
export const artifactsClient = createTaraArtifacts({ baseUrl: "", token: async () => (await authorization()).authorization.slice("Bearer ".length) });

/** The tools that leave an artifact different (`crates/artifacts/src/tools.rs`). */
export const changesArtifacts = (tool: string) =>
  tool === "create_artifact" || tool === "create_artifact_file" || tool === "edit_artifact" || tool === "delete_artifact_file";
