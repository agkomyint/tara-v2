import { createTaraChat } from "@tara/sdk";

import { authorization } from "@/lib/core";

/** The website calls its own address; `next.config.ts` passes it on to the core. */
export const chatClient = createTaraChat({ baseUrl: "", token: async () => (await authorization()).authorization.slice("Bearer ".length) });
