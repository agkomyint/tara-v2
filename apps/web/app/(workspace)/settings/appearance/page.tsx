import { redirect } from "next/navigation";

/** Settings open as a dialog now, like v1; this address keeps working by opening it. */
export default function Page() {
  redirect("/chat?settings=appearance");
}
