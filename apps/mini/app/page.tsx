import Link from "next/link";

export default function Page() {
  return (
    <main>
      <h1>mini is up</h1>
      <p>
        Small Next.js app in <code>apps/mini</code>. It runs on its own port — the core is not started, not
        rebuilt, not deployed.
      </p>
      <div className="card">
        <p>
          API check: <code>GET /api/hello</code>
        </p>
        <p>
          Core check (needs core running): <code>GET /api/core-health</code>
        </p>
        <p>
          Demo: <Link href="/detect">copy-paste detector →</Link>
        </p>
        <p>
          Lab: <Link href="/lab">train a tiny human-vs-bot model →</Link>
        </p>
      </div>
    </main>
  );
}
