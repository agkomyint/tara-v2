import { redirect } from "next/navigation";

/** Models live in Orbit now; this address keeps working by going back to chat. */
export default function Page() {
  redirect("/chat");
}
