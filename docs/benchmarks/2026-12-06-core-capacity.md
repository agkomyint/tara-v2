# Core capacity: 2026-12-06

How much one copy of the Rust core can carry, measured before serving. Part one of the benchmark report; the
long-horizon runs with real models (Kimi K3, then Nemotron) come next, in their own file.

## What ran

- **The real core path.** `crates/chat/tests/load.rs` starts one core copy (`tara_chat::work`, the same queue,
  claims, leases, heartbeats, auto context, Redis log and tools) and serves Tara Gateway's real
  `/v1/chat/completions` on a port. Chat reaches it over HTTP with each person's built-in key, as in
  production, and the gateway holds and settles credit on every call.
- **Model: a stand-in.** First piece after 0.6 s, the rest in 20 pieces, 1.5 s a call. It calls the `look` tool
  3 times, then answers, so a reply is 4 model calls and 3 tool calls. The tool returns 4 KB at once. No real
  provider was called, so this measures the core and not AWS.
- **Database: a throwaway Neon branch.** Project `akm`, branch `load-test` (schema only, no member data). Each run
  makes a database of its own on it.
- **Redis:** local, 0.1 ms a round trip.
- **Machine:** this laptop. i9-11900H, 8 cores and 16 threads, 15.7 GB RAM, Windows 11. Release build.
- **Run with:** `scripts/load.ps1 <scenario> @{ ... }`, with `TEST_DATABASE_URL` set to the branch.

## Results

The ideal reply time is 6.0 s (4 model calls of 1.5 s each); anything above that is the core's overhead.

| Scenario | Pool | Replies | Failed | Most running | Replies/s | Model calls/s | Tool calls/s | Reply p50 / p95 | Send p50 | Core CPU peak | Core RAM peak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 chat, 5 queued | 20 | 5 | 0 | 1 | 0.10 | 0.4 | 0.3 | 32.9 / 51.7 s | 2.1 s | 0.09 cores | 19 MB |
| 1 person, 16 chats | 20 | 16 | 0 | 16 | 0.44 | 1.8 | 1.3 | 33.2 / 34.6 s | 4.9 s | 0.09 | 24 MB |
| 1 person, 40 chats | 20 | 40 | **sends failed** | n/a | n/a | n/a | n/a | n/a | n/a | 0.06 | 18 MB |
| 20 people | 20 | 20 | 0 | 20 | 1.44 | 5.8 | 4.3 | 11.6 / 12.7 s | 1.0 s | 0.11 | 24 MB |
| 100 people | 20 | 100 | 0 | 49 | 2.19 | 8.8 | 6.6 | 30.7 / 41.9 s | 2.1 s | 0.12 | 27 MB |
| 250 people | 20 | 250 | 0 | 51 | 2.45 | 9.8 | 7.4 | 59.2 / 93.9 s | 3.9 s | 0.17 | 29 MB |
| 250 people | 80 | 250 | 0 | 58 | 4.74 | 19.0 | 14.2 | 31.9 / 48.2 s | 1.9 s | 0.18 | 36 MB |

Notes:

- **One chat, 5 queued.** The replies are serial by design, so the queue time adds up. Each reply took about 10 s
  of work.
- **One person, 40 chats.** 40 sends at the same instant hit the pool's 10 s timeout and returned 500. See
  finding 3.

## What it means

1. **CPU and RAM are not the limit.** At its busiest the core used 0.18 of 16 threads and 36 MB. On compute alone,
   this laptop could carry thousands of replies at once. Every ceiling we hit came from the database.
2. **The limit is database round trips, multiplied by the distance to the database.** From here to Neon in
   Singapore, a round trip is 37 ms. A reply makes roughly 200 statements, and a send about 10. With 20
   connections, the most one copy can push is about 540 statements a second. That is the 2.4 replies a second
   seen above, and 4× the connections roughly doubled it.
   - With the core in the same region as Neon (`ap-southeast-1`, about 1 ms a round trip), the same work should
     take about a thirtieth of the time.
   - **Not measured.** It needs a run from a Linux server in that region.
3. **Locks held across round trips set hard ceilings.**
   - *Sending:* `store::send` holds the account row (`FOR UPDATE`) for about 10 statements. One person's
     messages therefore go one at a time: about 0.4 s each from here.
     - 16 sends at once took 4.9 s (p50).
     - 40 sends at once waited past the 10 s pool timeout and failed with 500.
     - The wallet's hold and settle lock the same account, which is why 16 replies for one person took 33 s and
       not 12.
   - *Claiming:* `store::claim` takes one global advisory lock for about 4 statements, so every copy together
     can start only about 6 replies a second from here. That is the likely next ceiling after the pool. In
     region it should be about 250 a second.
4. **The per-chat queue works.**
   - 5 messages sent at once to one chat ran one at a time, in order, with nothing lost (`most_running` = 1).
   - The web now lets a person send while a reply runs and shows the message as Queued.
5. **The per-person limit works.** 16 chats ran at once for one person and no more (`CHAT_PER_ACCOUNT`); the rest
   waited.
6. **Long sessions stay small.** The prompt each call sends stayed at about 6 KB on short replies. Auto context
   (`crates/chat/src/context.rs`) caps it at the model's budget however long a session runs (see AGENTS.md,
   Chat).

## Changed because of this run

- **`tara_db::connect` no longer pings a connection before handing it out.** sqlx's default `test_before_acquire`
  sent an extra round trip with every query, so 37 ms became 63 ms.
  - Now: `test_before_acquire(false)`, and idle connections close after 60 s, before Neon suspends a compute
    (after 5 minutes).
  - This halves the time of every query the core makes to a remote database.
- **The load test now goes through Tara Gateway over HTTP** with built-in keys and credit, as production does.
  Before, it never reached the model (`CORE_API_KEY is not set`).

## Postgres on Windows is not usable for this

Local Postgres 18.6 and 19.0 on this laptop took 100 to 680 ms a statement through sqlx, while Redis and a raw
TCP connect took under 1 ms. Disk sync on commit is part of it, at 118 ms. The rest was not found; it is not the
protocol, IPv4 or IPv6, or the Postgres version. The numbers above therefore use Neon over the internet: slower
per round trip than a server would see, but stable and real Postgres.

## What to do before serving

1. **Run the core in the same region as its database.** Everything above scales with round-trip time.
2. **Give a copy more connections** (`CORE_DB_CONNECTIONS`, default 20), within Neon's limit for the compute size.
   It is the cheapest lever: 4× gave 2×.
3. **Shorten what runs under a lock.**
   - `store::send`: one statement, or the account lock taken last.
   - The wallet hold and settle.
   - `store::claim`.
   These are the next ceilings once the database is close.
4. **Repeat these runs from a Linux server in `ap-southeast-1`** before quoting a number of users. Until then, the
   honest figure for one copy, from this laptop, is about 50 replies running at once and 10 to 19 model calls a
   second, with no CPU or memory pressure.

## Not covered yet

- Real models: how long one prompt can work, subagents, auto context under real load. Next report.
- Several core copies at once.
- Streaming watchers, meaning many people watching replies through `/v1/turns/{id}/events`.
- Tools that take time. These tools answer at once; real ones (search, sandboxes) wait on others but hold no
  database connection while they do.
