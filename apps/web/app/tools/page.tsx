import { createTara, type Tool } from "@tara/sdk";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";

export const metadata: Metadata = { title: "Tools", robots: { index: false } };

/** The key stays on the server: this page only renders what the core says. */
async function loadTools(): Promise<Tool[] | null> {
  const { CORE_URL = "http://127.0.0.1:4870", CORE_API_KEY } = process.env;
  if (!CORE_API_KEY) return null;
  return createTara({ baseUrl: CORE_URL, apiKey: CORE_API_KEY }).tools.list().catch(() => null);
}

/** A development page: nobody can sign in yet, so production answers 404. */
export default async function ToolsPage() {
  await connection();
  if (process.env.NODE_ENV === "production") notFound();
  const tools = await loadTools();
  return (
    <main className="mx-auto w-full max-w-2xl px-6 py-16">
      <h1 className="text-2xl font-semibold">Tools</h1>
      {tools ? (
        <ul className="mt-8 divide-y divide-foreground/10">
          {tools.map((tool) => (
            <li key={tool.name} className="py-3">
              <p className="font-mono text-sm">{tool.name}</p>
              <p className="text-sm opacity-70">{tool.description}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-8 text-sm opacity-70">The core is not reachable. Start it and set CORE_API_KEY.</p>
      )}
    </main>
  );
}
