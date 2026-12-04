// Passkey sign-in for HQ. There is no password or social sign-in here.
import { passkeyClient } from "@better-auth/passkey/client";
import { createAuthClient } from "better-auth/react";

export const auth = createAuthClient({ basePath: "/api/hq-auth", plugins: [passkeyClient()] });

type Outcome = { error?: { message?: string } | null } | null | undefined;

function check(result: Outcome, fallback: string) {
  if (result?.error) throw new Error(result.error.message || fallback);
}

export async function signIn() {
  check(await auth.signIn.passkey(), "Sign-in did not finish.");
}

/** From an invite link: signs out first, because the link must not act on whoever is signed in. */
export async function enroll(token: string) {
  await auth.signOut();
  check(await auth.passkey.addPasskey({ context: token, createSession: true }), "The passkey was not saved.");
}

export async function addAnotherPasskey(name: string) {
  check(await auth.passkey.addPasskey({ name }), "The passkey was not saved.");
}

export type Passkey = { id: string; name?: string | null; createdAt?: string | null };

export async function listPasskeys(): Promise<Passkey[]> {
  const response = await fetch("/api/hq-auth/passkey/list-user-passkeys", { cache: "no-store" });
  if (!response.ok) throw new Error("Your passkeys could not be listed.");
  return (await response.json()) as Passkey[];
}

export async function removePasskey(id: string) {
  const response = await fetch("/api/hq-auth/passkey/delete-passkey", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id }),
  });
  if (!response.ok) throw new Error(((await response.json().catch(() => null)) as { message?: string } | null)?.message ?? "The passkey was not removed.");
}

export const signOut = async () => void (await auth.signOut());
