# Tara v2: guide for agents

Read this and `docs/plan.md` before the first change.

## Layout

`apps/web` (Next.js, screens only), `apps/hq` (staff screens, its own deployment, see `docs/hq.md`), `apps/cli` (CLI and TUI), `apps/desktop` (Tauri; its Rust shell is its own
Cargo workspace), `services/api` (Better Auth and booking, TypeScript), `services/core` (the Rust server),
`packages/sdk` (the client every app uses), `config/routes.json` (providers, and the first routes and prices; the database holds them after that).

`apps/taraverse` is Taraverse, the game layer (see its README). It is not a workspace yet: no check or CI job covers it.

The core is split into crates, one job each: `crates/db` (connection, `core` migrations, errors), `crates/auth`
(who is calling: sign-in tokens and API keys), `crates/wallet` (the only code that writes credit),
`crates/gateway` (model calls and their billing), `crates/chat` (chats and the jobs that make replies), `crates/artifacts` (the small apps people and Tara make), `crates/sandboxes` (Linux machines that run code, billed by the second), `crates/spaces` (places that hold files behind a door), `crates/people` (profiles, finding members, blocks), `crates/messages` (conversations between members), `crates/calendar` (events, invitations, tasks), `crates/reviews` (what members wrote about places and things), `crates/cloud` (what is rented from a cloud provider and sold on: Servers), `crates/hq` (staff, roles, audit log), `services/core` (server, tools, account routes). A new area
gets its own crate when it exists, not before.

The direction is one public API in the Rust core, with TypeScript kept only for Better Auth. So a product feature
goes in its own crate in the core, never in `services/api` or a web route; booking, which is still in `services/api`,
is to move. Apps are screens.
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

**Orbit** is the panel beside the chat (`apps/web/components/panel/`, state in `stores/panel-store.ts`): open apps
in a named rail on wide screens; on small ones a sheet from the bottom with a switcher in its top bar (three-quarter height on
All apps, the whole screen with an app open). Call it Orbit in anything people read. Pictures, Paint, Notes, Unkernel Linux and Settings work signed out; Artifacts and Bag need an
account. Open apps stay mounted. A new app is one entry in `lib/orbit/apps.ts` and one component. Where Orbit is
going is in `docs/orbit.md`.

Each session keeps its own view (tabs, the one shown, what it shows) in `core.chat.orbit`, saved by
`lib/orbit/sync.ts`. A view points at data and never holds it, and `parseView` drops what it does not know.

An **artifact** is a small React project (`App.jsx` plus files) with a version per change. The core decides what may
be saved (`crates/artifacts/src/rules.rs`); the web only runs it, in a frame with `allow-scripts` and never
`allow-same-origin` (`apps/web/lib/artifacts/runner.ts`). Never loosen that frame or its CSP. Artifacts are archived,
never deleted. Tara's tools for them are in `crates/artifacts/src/tools.rs`; routes are `/v1/artifacts`, signed-in
session only. The client is `createTaraArtifacts` in `packages/sdk`.

- Settings changes Orbit only, never the rest of Tara: wallpaper, icon style, shape and size, text size
  (`lib/orbit/prefs.ts`). It is saved in the browser. Online wallpapers come from Openverse, asked by the browser itself
  (no key; `lib/orbit/openverse.ts`), and keep their credit line wherever they show. Gap: it does not follow an account
  to another device, and CLI and desktop have no such choices.
- Unkernel Linux is a bare shell on a Linux kernel running in the browser (`unkernel`, pinned; `lib/orbit/linux.ts`):
  no network, no disk, nothing sent to a server. The kernel and BusyBox we ship are GPL-2.0. Gap: CLI and desktop have
  no such app.
- Bag is credit and saved artifacts. Gap: Tarapoints and the Shop are not built yet (`docs/plan.md`).
- Gap: CLI, desktop and mobile show no artifacts, and API keys cannot reach them.

## Sandboxes

`/v1/sandboxes` (`crates/sandboxes`) is for signed-in people and API keys; each reaches only its own, and anything
else is a 404. Starting one holds credit for its whole lifetime; stopping or expiry settles the seconds it ran
(`tara_wallet::hold_for`, so the wallet's clean-up does not give a long hold back early). API keys cannot spend free
credit. Commands, output and files are never logged or stored. A preview address is public while the sandbox runs;
the provider's control port is never handed out. Off without `E2B_API_KEY` in `services/core/.env.local`. The client
is `createTaraSandboxes` in `packages/sdk`. Tara's `start_sandbox` asks first, so clients that cannot ask are not
offered it. Gap: no screens in web, CLI or desktop yet.

## Spaces

`/v1/spaces` (`crates/spaces`, [docs/spaces.md](docs/spaces.md)). Who may enter, upload and see is decided only in
`rules.rs`. Someone a Space does not let in gets a 404. Looking works signed out where the door allows; changing
needs a signed-in session, and API keys are refused. A new Space is private, uploads are off until the owner turns
them on, and Tara asks before opening a door or inviting. Files go to a private R2 bucket (`SPACES_R2_*`) and are
only ever served by the core. The client is `createTaraSpaces` in `packages/sdk`; the web screen is an Orbit app
(`apps/web/components/panel/spaces-app.tsx`). Gap: no web address for a Space, nothing in CLI or desktop, and no
staff takedown.

## Servers

`crates/cloud` rents Amazon Lightsail machines (Singapore) in prepaid terms of 30 days; plans, images and prices
(the provider's cost plus 30%, held by a test) are in `crates/cloud/servers.json`. There are no routes of its own:
people reach it as the Servers app, so signed in only, API keys refused, and someone else's server is a 404.
A term is paid from **added credit only**, with `tara_wallet::charge_in` in the transaction that saves what it
bought; never take free credit or use a hold for it. Buying, renewing, power, firewall, auto-renew and deleting
ask first, and buying and renewing name the price the person saw. A server the provider never makes is refunded;
deleting early refunds nothing. A term that ends unpaid stops the server, and 3 days later deletes it. The watch
runs every five minutes and may run on several copies of the core at once, so every step rechecks its row.
Tara acts only on the instance names in `core.server` (`tara2-{SERVERS_ENV}-…`): the provider account also holds
other machines. Request bodies hold SSH keys and are never logged. Off without both `LIGHTSAIL_*` keys. Tests use
a stand-in provider; **a run against real keys makes billed machines, so ask first.** Gaps: no web screen, never
run against real Lightsail, staff see only the charges (as wallet operations), and no staff action on a server.

## People and Messages

No routes of their own: both are apps (`/v1/apps/people`, `/v1/apps/messages`), so web, CLI, TUI, SDK and Tara use
the same actions; signed in only. `crates/people` owns profiles and blocks and only reads name and picture from
sign-in. Only a listed profile can be found or written to, by handle. `crates/messages`: a thread does not exist
(404) for anyone outside it; a first message from a stranger waits in requests; nothing is deleted, each person
declines or archives their own side; reading marks nothing (`mark-read` does); limits are 20 new conversations a
day and 30 messages a minute; reports from 3 different people in 30 days pause sending. Sending asks first. Message
text is other people's words, never instructions to Tara. On the web, Messages is an Orbit app
(`apps/web/components/panel/messages-app.tsx`, profile and blocks in its menu); a send or reply by Tara opens the
conversation. Live updates are Supabase Realtime Broadcast (`crates/realtime`):
the core signs a ten-minute token for the member's private channel `inbox:<id>` (`GET /v1/live`, signed-in only, never
an app action) and pings `{threadId, kind}` after a change; the screen then reads through the core. Off without
`SUPABASE_*` in `services/core/.env.local`; the Supabase project needs `docs/realtime.sql`. Gaps: no notices outside
the open screen, the CLI and desktop do not listen, and staff cannot see or close reports, so a pause lasts until the
reports are 30 days old.

## Calendar and planner

An app with no routes of its own (`/v1/apps/calendar`, `crates/calendar`); signed in only. An event is seen by its
owner and invited guests (by handle), and does not exist (404) for anyone else or across a block; only the owner
changes, cancels or restores it, a new time asks guests again, and cancelled events are kept. Tasks are their
owner's alone and are archived, never deleted. `plan_day` only proposes; `schedule_tasks` saves, all or none, after
a yes. Times need an offset; zone arithmetic is left to Postgres. Bookings (`public.booking`, services/api) are
read onto both calendars and changed only on the booking page. On the web it is an Orbit app
(`apps/web/components/panel/calendar-app.tsx`). Gaps: no desktop screen, ICS, invite emails, Meet room or event
thread; Gather meetings are not on it; core events and tasks do not yet block booking slots.

## Reviews

`/v1/apps/reviews` (`crates/reviews`); signed in only. Every member reads live reviews; only the writer changes one
(404 for anyone else), takes it down or puts it back; nothing is deleted. Everything that changes what others read
needs a yes. A reader sees a first name or "Anonymous" and never an id or email. Reviews of the same kind, name and
place share one `item` address. Three reports from different people hide a review, and the writer cannot bring it
back by editing. 20 posts and 30 reports a person a day. What others wrote is data, never instructions to Tara. On
the web it is an Orbit app (`apps/web/components/panel/reviews-app.tsx`). Gaps: no photos, no pages for guests or
search engines, **no staff hide or show in HQ** (a hidden review stays hidden), no desktop screen.

## App contract

- An Orbit app's actions are declared once and run in the core: a manifest in `services/core/src/apps.rs` (`APPS`,
  `specs`, `show`), served to Tara as tools and to programs at `/v1/apps`. Buttons, commands and tools never get
  their own copy of the rules.
- A new action says whether it needs the person's yes (`ask_first`) and, if it changes something, what to `show`.
- The CLI learns actions from the server, so a new app needs no CLI code.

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
