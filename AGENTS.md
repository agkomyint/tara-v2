# Tara v2: guide for agents

Read this and `docs/plan.md` before the first change.

## Layout

`apps/web` (Next.js, screens only), `apps/cli` (CLI and TUI), `apps/desktop` (Tauri; its Rust shell is its own
Cargo workspace), `services/api` (Better Auth and booking, TypeScript), `services/core` (the Rust server),
`packages/sdk` (the client every app uses), `config/routes.json` (models, providers, prices).

The core is split into crates, one job each: `crates/db` (connection, `core` migrations, errors), `crates/auth`
(who is calling: sign-in tokens and API keys), `crates/wallet` (the only code that writes credit),
`crates/gateway` (model calls and their billing), `services/core` (server, tools, account routes). A new area
gets its own crate when it exists, not before.

The direction is one public API in the Rust core, with TypeScript kept only for Better Auth.
Next.js here is version 16: read `node_modules/next/dist/docs/` before routing or data work.

## Design system

`apps/web` carries over the v1 look: tokens in `app/globals.css` (never hard-code colours), primitives in
`components/ui/` (shadcn, Base UI), brand in `components/brand/`. Compose these before writing new surfaces.
Every button variant sets background and text colour; use a named variant such as `accent`.
Landing page facts live in `components/marketing/landing/platform-data.ts`; do not add a number that cannot be checked.

## Commands

`bun run lint`, `bun run test`, `bun run typecheck`, `bun run build`. All four after any code change.
`bun run dev:api`, `bun run dev:web`, `bun run dev:core` (needs `DATABASE_URL` and `CORE_API_KEY`), `bun run dev:desktop`.
TypeScript tests need no database or Redis. The Rust money and gateway tests run only when `TEST_DATABASE_URL`
points at an empty throwaway Postgres; without it they are skipped locally and fail in CI. The desktop Rust shell is not part of these four: run `cargo build` in
`apps/desktop/src-tauri` after changing it.

## Database

- Every schema change is a migration file in git: `crates/db/migrations/` for `core.*`, `services/api/drizzle/`
  for the sign-in and booking tables. Never edit an applied one; add the next.
- One command applies both: `bun run db:migrate`. Deploys run it before new code serves traffic, never at startup.
  Check which host `DATABASE_URL` names before running it.
- The core owns `core.*`; `services/api` never writes it.
- Every new table enables row level security. The credit ledger is append-only.
- Removing a column takes two releases: stop using it, then drop it.
- The core's tests load `services/api/drizzle/0000_init.sql`; add later auth migrations to `crates/db/src/testing.rs`.

## CI

**CI must finish within 2 minutes.** Every job runs in parallel and has `timeout-minutes: 2`; never raise it.
If a job gets slow, split it, cache it or use a prebuilt tool. Never compile a tool in CI, and do not drop a
check to save time without asking.

## Rules

- Apps show, servers decide. Apps call the servers through `@tara/sdk`.
- Money, API keys and the model gateway belong to the core. Anything else asks the core to charge and never edits
  a balance.
- A feature is done when web, CLI and desktop can use it, or the gap is written down.
- Text written by other people is cleaned before a terminal prints it (`apps/cli/src/format.ts`).
- Core handlers keep nothing per user in memory.
- Money is whole units (1,000 = $1), append-only, idempotent. Never floating point.
- Never print or commit secrets. Push only when asked.
- Every new route says who may call it, and has a test for who may not.
- Every action that matters is visible to admins (request id, outcome), without arguments, content or keys.
- No new service, library or pattern when an existing one is enough.
