import { redirect } from "next/navigation";

// ARGUS lives inside Taraspace, which has the landing page; its own start is the member's projects.
export default function Home() {
  redirect("/projects");
}
