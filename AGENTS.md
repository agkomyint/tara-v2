# Tara v2: guide for agents

Read this and `docs/plan.md` before the first change.

## Layout

`apps/web` (Next.js, screens only), `apps/hq` (staff screens, its own deployment, see `docs/hq.md`), `apps/cli` (CLI and TUI), `apps/desktop` (Tauri; its Rust shell is its own
Cargo workspace), `services/api` (Better Auth and booking, TypeScript), `services/core` (the Rust server),
`packages/sdk` (the client every app uses), `config/routes.json` (models, providers, prices).

The core is split into crates, one job each: `crates/db` (connection, `core` migrations, errors), `crates/auth`
(who is calling: sign-in tokens and API keys), `crates/wallet` (the only code that writes credit),
`crates/gateway` (model calls and their billing), `crates/chat` (chats and the jobs that make replies), `crates/artifacts` (the small apps people and Tara make), `crates/hq` (staff, roles, audit log), `services/core` (server, tools, account routes). A new area
gets its own crate when it exists, not before.

The direction is one public API in the Rust core, with TypeScript kept only for Better Auth.
Next.js here is version 16: read `node_modules/next/dist/docs/` before routing or data work.

## Chat

Replies are made by the core, never by an app. Sending saves the message and a `core.turn` job and answers at once;
any core copy takes the job. Apps only watch (`/v1/turns/{id}/events`) and only `stop` ends a reply. The client is
`createTaraChat` in `packages/sdk`.

- Chats run in parallel; one reply at a time, in order, inside a chat. `CHAT_PER_ACCOUNT` (16) replies and subagents
  run at once per account and `CHAT_PER_COPY` (256) per core copy; the rest wait.
- A reply may start up to 50 subagents (`spawn_agent`), one level deep. Each is its own job and spends the person's credit.
- A copy that dies loses only its unfinished step. A tool call is recorded before it runs and is not repeated unless
  its manifest says `repeatable: true`. A tool is offered to chat only when its manifest says `chat: true`.
- Asking the person: an app that sends `ask: true` gets two things. Tara may put a question (`ask_user`), and tools
  whose manifest says `ask_first: true` are offered, each call running only after the person says yes to its exact
  arguments. The reply is `waiting` and holds no worker. It is answered at `/v1/turns/{id}/calls/{call}`; no answer
  in 24 hours, a new message or `stop` closes it with nothing done. Subagents and apps that do not send `ask` are
  never offered either, and a call made anyway does not run. At most 10 asks per reply. `ask_first` guards chat only,
  not the same tool called through the API or MCP.
- Redis holds the pieces of replies being made, so the core needs `REDIS_URL`; Postgres holds everything that lasts.
- Gap: CLI, desktop and mobile have no chat screens yet. They hold a device session and need the core's short-lived
  token before they can use `createTaraChat`. Tools that run on the person's computer (files, commands) wait for those
  screens; they will also need an app to claim a call so that only one runs it.

## Orbit and artifacts

**Orbit** is the panel beside the chat (`apps/web/components/panel/`, state in `stores/panel-store.ts`): apps in
tabs. Call it Orbit in anything people read. Pictures, Paint and Notes work signed out; Artifacts and Bag need an
account. Open apps stay mounted. A new app is one entry in `APPS` and one component.

An **artifact** is a small React project (`App.jsx` plus files) with a version per change. The core decides what may
be saved (`crates/artifacts/src/rules.rs`); the web only runs it, in a frame with `allow-scripts` and never
`allow-same-origin` (`apps/web/lib/artifacts/runner.ts`). Never loosen that frame or its CSP. Artifacts are archived,
never deleted. Tara's tools for them are in `crates/artifacts/src/tools.rs`; routes are `/v1/artifacts`, signed-in
session only. The client is `createTaraArtifacts` in `packages/sdk`.

- Bag is credit and saved artifacts. Gap: Tarapoints and the Shop are not built yet (`docs/plan.md`).
- Gap: CLI, desktop and mobile show no artifacts, and API keys cannot reach them.

## Design system

`apps/web` carries over the v1 look: tokens in `app/globals.css` (never hard-code colours), primitives in
`components/ui/` (shadcn, Base UI), brand in `components/brand/`. Compose these before writing new surfaces.
Every button variant sets background and text colour; use a named variant such as `accent`.
Anything that scrolls as a panel or list uses `ScrollArea` (`components/ui/scroll-area.tsx`), not `overflow-auto`;
only text boxes, code blocks and the page itself scroll natively.
Landing page facts live in `components/marketing/landing/platform-data.ts`; do not add a number that cannot be checked.

## Commands

`bun run lint`, `bun run test`, `bun run typecheck`, `bun run build`. All four after any code change.
`bun run dev:api`, `bun run dev:web`, `bun run dev:hq`, `bun run dev:core` (needs `DATABASE_URL`, `CORE_API_KEY` and `REDIS_URL`), `bun run dev:desktop`.
TypeScript tests need no database or Redis. The Rust money, gateway and chat tests run only when `TEST_DATABASE_URL`
points at an empty throwaway Postgres (chat tests also need Redis, `TEST_REDIS_URL`); without it they are skipped locally and fail in CI. The desktop Rust shell is not part of these four: run `cargo build` in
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
