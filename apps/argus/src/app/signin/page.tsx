import { SignInJump } from "./jump";

// ARGUS keeps no sign-in of its own. Orbit shows it in a frame, and Taraspace's sign-in page will not load inside
// one, so this page sends the whole tab there; Taraspace brings the person back to ARGUS after.
export default async function SignIn({ searchParams }: { searchParams: Promise<{ back?: string }> }) {
  const back = (await searchParams).back ?? "";
  const path = back.startsWith("/") && !back.startsWith("//") ? back : "/projects";
  return <SignInJump to={`/login?next=${encodeURIComponent(`/argus${path}`)}`} />;
}
