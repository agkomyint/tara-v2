import { createTaraApps } from "@tara/sdk";

import { authorization } from "@/lib/core";

/** Any core app's actions, for screens that run them directly. */
export const appsClient = createTaraApps({
  baseUrl: "",
  token: () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length)),
});
