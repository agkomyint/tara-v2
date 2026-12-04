import { createTaraApi } from "@tara/sdk";

/** The website calls its own address; `next.config.ts` passes it on to the API with the sign-in cookie. */
export const api = createTaraApi({ baseUrl: "" });

export const errorText = (problem: unknown) => (problem instanceof Error ? problem.message : "Something went wrong.");
