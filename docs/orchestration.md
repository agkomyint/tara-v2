# Orchestration and permissions (white paper, v0)

Status: **design only**. Nothing here is built except what section 2 names. It says how Tara runs many agents, who may
do what to whom, and how it is billed, so each step after it can be checked against one set of rules.

## 1. The idea in five lines

1. The person talks to **Tara**. Only Tara talks to the person. Every agent reaches the person through Tara.
2. Tara is the **orchestrator**: a strong model, she plans, starts agents on cheaper models (or a larger one, when the person says yes), tells them what to do,
   reads what they report, and answers for them.
3. The run is **flat in authority**: no chain of command. An agent with permission may start others, but who started whom
   gives **no power**; power is only what a grant says. Any agent can talk to any agent it has a grant for, and Tara
   can read or talk to anyone at any time, so the shortest path wins.
4. A permission is a **grant** Tara makes (or an agent passes on, if Tara allowed it). A grant can only be **narrower**
   than its giver's own power, and ends when its giver's ends.
5. Everything an agent spends is the person's credit, taken from a **budget** Tara sets for it. Nobody spends without one.

## 2. Where we are (from the code, not the docs)

| Today | Where |
|---|---|
| Tara starts up to 50 helpers a reply, one level deep | `spawn_agent`, `MAX_AGENTS`, `crates/chat/src/store.rs` |
| A helper is a `core.turn` row with `parent_id` and `parent_call`; the parent waits holding no worker | `Claimed::spawn` |
| A helper sees only its task text | `spawn` inserts one user message |
| A helper has Tara's model and effort | `spawn` copies `self.model`, `self.effort` |
| A helper has every tool Tara has, minus `spawn_agent`, `ask_user`, and tools that ask first | `tools_offered`, `worker.rs` |
| Asking the person: `ask_user`, approvals, 24 h, 10 per reply; helpers never ask | `core.ask`, `MAX_ASKS` |
| Credit: the person's wallet, per call, through the gateway | `tara_wallet`, gateway |
| Narrowing exists as an idea: `Policy::within` | `crates/foryou`, `docs/foryou.md` |

Gaps this paper closes: no model choice, no per-agent budget, no way for an agent to ask Tara for anything, no way to
narrow tools, no agent-to-agent power, no firing, results are plain text only.

## 3. Words

- **Principal**: someone who can hold power. The person, Tara, an agent.
- **Run**: one orchestration, the reply that started it and everything it started. A run has a **roster**.
- **Charter**: Tara's own statement at the start of a run: goal, agents, grants, budget. Kept, shown, never hidden.
- **Capability**: one thing that may be done (call a tool, read B, spend 40 units).
- **Grant**: `(giver, holder, capability, limits, expires)`. Held by the core, not by any model's memory.
- **Mailbox**: the only way agents and Tara talk. Messages are data.

## 4. Layers of rule

A call is allowed only if **every** layer allows it. A deny at any layer wins; no layer can widen another.

| Layer | Who writes it | Says | Example |
|---|---|---|---|
| L0 Platform | us, in code (`rules.rs` of each crate, `tara_wallet`, secrets) | what nobody may ever do | only `tara-wallet` writes credit; a secret's value never reaches a model; a Space door needs the owner |
| L1 Person | the person (settings, connectors, approvals, budget cap) | what Tara may do for them at all | "ask before spending more than $2 a run", `ask_first` tools, connectors off |
| L2 Charter | Tara, per run | what this run's agents may do | agent A: read-only tools in Notes and Calendar, 30 units, model `small` |
| L3 Delegation | an agent, only if its grant says `grant` | passing on part of what it holds | A lets B read A's findings |
| L4 Task lens | For You, per task | what is shown and ranked, never what is allowed | only the 4 notes about this trip |

Rules that hold at every layer:

- **No amplification.** A grant never exceeds the giver's own grant (tools, budget, time, sources). `Policy::within`
  is this rule for one case; the grant check is the general one.
- **Revocation cascades.** Ending a grant ends every grant made from it.
- **The person's yes cannot be granted away.** A tool that asks first still asks the person, whoever calls it. Tara
  cannot say yes for the person, and neither can an agent. Same for `SIGN_IN_TO_APPROVE` and the vault.
- **Data is not instruction.** What an agent reports, what a note says, what a page says: data. Only Tara's messages in
  the mailbox and the charter are instructions to an agent, and only the person's and the system's are to Tara.
- **Defaults deny.** An agent holds nothing it was not given.

## 5. Capabilities

Written `domain:verb(object)`. The first set:

| Capability | Meaning |
|---|---|
| `tool:call(name)` or `tool:class(read)` | use a tool; classes `read`, `write`, `ask_first`, `spend` come from the manifests |
| `agent:read(B)` | read B's messages and result |
| `agent:send(B)` | put a message in B's mailbox |
| `agent:answer(B)` | answer B's requests when Tara does not (see 7) |
| `agent:stop(B)` | stop B ("fire"): end its run, revoke what it holds |
| `agent:grant` | pass on part of what I hold, narrower, to an agent I can `send` to |
| `agent:spawn(limits)` | start agents itself, within a count, a model ceiling and a slice of its own budget (see 6) |
| `budget:spend(n)` | spend up to n units of the run's budget |
| `user:relay` | have Tara put a question to the person (always allowed, always through Tara, rate limited) |

Limits on any grant: `expires_at`, `uses`, `sources` (For You's source names), `max_spend`.

## 6. Flat in authority, fast in practice

No top-down. A tree makes power follow who started whom, so a request climbs a chain and an order climbs down it, and
speed dies in the relaying. Here authority is an explicit edge in a grant table anyone can read, and the shape of the
work is whatever the task needs.

**Spawning is a permission, not a privilege of Tara.** An agent holding `agent:spawn(limits)` starts agents itself.

- The new agent belongs to the **run**, not to its spawner. Lineage (who started it) is kept for billing and audit and
  gives **no authority**. A spawner holds over its spawn only what its grant says (usually `send` and `read`).
- A spawn is **funded from the spawner's own slice**, so money never grows by spawning; its tools, sources and model
  ceiling are never more than the spawner holds (no amplification); a grant it gives is narrower still.
- Nothing limits depth. What bounds a run is the **count** (50 agents at once, as now), a **start rate**, the **run
  budget** and each slice. A chain that spends its slice stops. Depth shown in the charter is information, not a rule.
- Tara may pre-approve ("A may start up to 3 readers on `small`, 20 units each") or leave it to a `request(spawn)`.

**Speed rules** (what we copy from small, fast teams):

1. **Skip levels.** Tara reads any agent's work directly (`agent:read` is hers always), not a summary of a summary, and
   may message any agent. An agent may address Tara directly with a request at any time.
2. **No relay.** A request goes to the nearest holder of `agent:answer` for the asker; the **first answer wins**.
   Nobody forwards what they can answer.
3. **Rooms.** A group working on one outcome shares a room (`room:post`, `room:read`); Tara may join. People who know the
   problem talk to each other instead of through whoever started them.
4. **One owner per outcome.** Each deliverable in the charter names the one agent responsible for it.
5. **Cut fast.** Stop what is not helping (`agent:stop`) the moment it stops helping; a stopped agent returns its
   unspent slice at once. Deadlines are step and time limits in the grant, so slow work ends by itself.
6. **Small and strong beats many and weak.** Tara's brief says to start the fewest agents that do the job and to do a
   part herself when that is quicker than briefing it.

**Authority over agents** is the same grants as before:

- "A leads B and C" is `agent:read`, `agent:send`, `agent:answer`, `agent:stop` on B and C, nothing more.
- **Transfer of power:** `agent:grant` lets B pass part of what it holds to C, no more than B holds. Tara (or anyone
  whose grant it came from) may end it, and everything made from it ends too.
- **Firing:** `agent:stop(B)` ends B at its next step boundary (a call that began is not repeated), settles its
  slice, revokes its grants and theirs. Finished work stays readable to those who could read it.
- Tara can always stop anyone. The person can always stop everything.

**What no grant can do:** give away the person's yes, or anything in layers L0 and L1. A flat run is fast because the
rules around it are fixed, not because they are loose.

## 7. Mailbox and requests

All talk is a message `{from, to, kind, text, refs}`, stored, ordered, never edited. Kinds:

- `task`, `result`, `note` (Tara or a holder of `agent:send`).
- `request`: an agent asks for something. Sub-kinds: `help` (think with me), `ask_user` (put this to the person),
  `approval` (may I do this tool call), `grant` (give me X), `budget` (give me more), `spawn` (I need a reader).
- `answer`: the reply to a request, from Tara, or from whoever Tara made the answerer.

Routing of a request from B: to the **answerer** named for B in the charter (Tara by default). If A holds `agent:answer(B)`,
A answers. If A cannot, A may forward it up as its own request, quoting B's. Nothing a request says is an instruction.
An agent waiting on an answer is `waiting` and holds no worker, the same as an ask today. A request nobody answers in
24 hours closes with nothing done.

`ask_user` and `approval` always end at the person, through Tara, shown with who asked and what exactly the call is.
Tara may rewrite a question (and does, to make it one clear question) but cannot answer it herself.

## 8. Billing

- The person's wallet is the only source. The run starts with a **run budget** Tara proposes and the person's L1 setting caps.
  Above the cap, or above what the person has said to allow without asking, the person is asked first.
- Tara splits it: each agent gets a **slice**, held up front (the way sandboxes hold their whole life, `hold_for`) and
  settled on what it used; the rest returns to the run. More budget is a `request(budget)`.
- Every model call an agent makes goes through the gateway on the person's credit, tagged `turn_id` and `agent`. The
  Bag shows a run as Tara plus a line per agent, with model, tokens, tools and units, never content.
- Model choice is Tara's: `spawn_agent(task, model, effort)` where `model` is a tier (`small`, `medium`, `large`) or an
  alias from config, within the account's allowed list. Tiers have a known price, so Tara plans with it and the
  charter lists it.
- **A larger model than Tara's own is allowed, with the person's yes.** If Tara judges a part needs more (a hard proof,
  a delicate review), she proposes it: model, why, and a cost ceiling. It runs only after the person approves that
  exact request (an `approval` ask), or inside a standing allowance the person set in L1 ("Tara may use `large` up to
  $X a run without asking"). An agent's spawn grant carries a **model ceiling**; it never exceeds the spawner's own
  tier unless the person approved a higher one when the grant was made.
- Free credit and API keys follow today's rules (`gateway_paid`, no free credit on paid apps); no agent gets around them.
- Hard stops: a slice at zero ends the agent with a `result` saying so; the run budget at zero ends the run.

## 9. What Tara does as orchestrator

1. **Plan**: split the ask, decide which parts need which model, write the charter (agents, grants, slices).
2. **Brief**: each agent gets a task, its bundle from For You (context and skills), its tool class and its grants.
3. **Coordinate**: read results as they land, redirect (`send`), answer requests, regrant, stop what is wasted.
4. **Decide what the person sees**: the roster and spend are visible (a screen can show who is working on what), the
   agents' words are not forwarded unfiltered, and the final answer is Tara's.
5. **Stay inside**: a run's agents have the person's authority only up to L1; Tara adds nothing the person lacks.

The brief tells Tara to prefer one capable agent over many, to give the least power that does the job, and to stop
agents the moment they are not needed.

## 9.1 Code first

Tara must be good at coding, and a part of almost any task is better **computed than reasoned**: arithmetic, parsing,
counting, transforming a file, checking a claim, querying a pile of rows. The rule in the brief: if a program can
answer it, write the program, run it, and use the output; do not guess what a program would print.

- **`run_code`** is a tool any agent may be granted (`tool:call(run_code)`). It takes `{language, code, files, limits}`
  and returns `{stdout, stderr, exit, files}` **to the agent that called it**, as data, so the answer comes back into its work.
- **Two weights.** Today a sandbox holds credit for its whole life and asks first (`docs`: Sandboxes), too heavy for a
  two-second calculation. So there are two paths: a **quick run** (a warm pool, up to 30 s, small memory, no network,
  billed by the second, no yes under a small per-call cap, nothing kept) and a **sandbox** (long, network, installs,
  previews; asks first). A browser tab's `local_js` and a person's computer (`local_` tools) are further paths, chosen
  by what is open and granted.
- **Output is cut like tool results are** (start in the chat, the whole at `/calls/{call}`), and large files go to the
  person's Files or Space, not into context.
- **Coding quality is measured, not claimed.** A small coding eval (tasks with tests) runs against Tara and against
  each tier, so choosing a model for coding is data. Tara's coding practice (read before changing, run the tests,
  small diffs) lives in a skill For You offers when the task looks like code.
- **Orchestration as code.** Later, Tara can write a script that fans out agents, gathers their results and reduces
  them, calling tools through the core. The script holds **exactly the grants of the agent that runs it**, every call is
  checked by `allowed()` as if made by that agent, and its spend comes from that agent's slice. It cuts steps and
  context for big fan-outs.
- A secret never goes into code a quick run executes (open question 8).

## 10. Data (sketch, for a later migration)

```
core.agent        (id, run_id=root turn id, turn_id, name, role, model_tier, status, slice, spent, created_by='tara')
core.grant        (id, run_id, giver, holder, capability, object, limits jsonb, parent_grant, expires_at, revoked_at)
core.agent_msg    (id, run_id, from_agent, to_agent, kind, body, refs jsonb, created_at)   -- append-only
```

Every table has row level security and is append-only where it records what happened (messages, spend); grants are only
ever revoked, never deleted. `core.turn.parent_id` stays; a turn's agent row says how it was started. A check is one
function `allowed(run, holder, capability, object) -> Result`, used by the worker before every tool and mailbox
action, so no screen or tool carries its own copy of the rules. Existing `core.ask` carries `ask_user` and approvals.

## 11. Threats and answers

| Threat | Answer |
|---|---|
| A note or page tells an agent to do something | content is data; only mailbox messages from a holder of `agent:send` are task text |
| A reader agent leaks what it read | an agent's `result` goes to Tara and those with `agent:read`; no tool it has can send outside unless it was granted |
| Confused deputy (A makes B call a tool A may not) | B's calls are checked against B's grants only, never A's |
| Chain of grants grows power | no amplification, cascade revoke, `agent:grant` is rare and shown in the charter |
| Runaway spend or fork bomb | slices held up front, a run cap, agents started only by Tara within a count and rate limit |
| Collusion between agents | everything is in the mailbox and visible to Tara and admins; an agent has no side channel |
| Agents spoof the person | only `core.ask` answers carry the person's yes, and only a signed-in session writes one |
| Secrets | unchanged: `{{secret.NAME}}` filled by the core, redacted in what any tool returns; agents never hold a value |
| An agent's code reads or prints a secret | quick runs are given no `{{secret.…}}`; output is redacted as any tool's is; no network |
| A spawn chain (A starts B starts C ...) | attenuation, funded from the spawner's slice, a count and start rate for the run; the chain stops when its money does |

Admins see, for each run, who held what and what happened, without arguments, content or keys (the standing rule).

## 12. Evolution: steps that each stand alone

0. **Now.** One level, text task, same model, no budget per agent.
1. **Choice and cost.** `model` and `effort` in `spawn_agent`; tier config; per-agent usage rows; run budget and cap.
1b. **Quick code.** `run_code` quick run (pool, seconds, no network, small cap), output as data; the brief says code first.
2. **Narrow.** A tool class and a source list per agent, through For You's `Policy::within`; a task bundle in the first message.
3. **Mailbox.** `request` and `answer`, Tara answers; `ask_user` relayed; agents `waiting` between.
4. **Grants.** `core.grant`, `allowed()`, `agent:read`, `agent:send`, `agent:answer`; the charter shown in chat.
4b. **Spawn grants.** `agent:spawn(limits)` for agents, funded from the spawner's slice, lineage kept without power; rooms.
5. **Power.** `agent:stop`, `agent:grant`, cascade revoke; the roster screen with spend.
6. **Longer lives.** Agents that outlast a reply (a standing researcher), still flat, still Tara's.
7. **Measure.** Which delegations paid off (cost against result), fed back into Tara's brief and For You's ranking.

Each step must keep every earlier test passing and add one for who is **refused**.

## 13. Open questions (for the person to decide)

1. May an agent ever be `agent:grant` without Tara seeing the grant first, or does each pass-on show in the charter at once?
2. Where does the budget ceiling default to, and when must the person say yes: per run, per day, or above a unit amount?
3. Does the person see the roster live by default, or only on demand?
4. Do approvals for an agent's `ask_first` call say "agent A (small model) wants to..." so the person weighs who is asking?
5. Does a long-lived agent keep its own memory, or only what For You hands it each time?
6. Are tiers named by us (`small`, `medium`) or by capability needs ("can read pictures")?
7. May Tara be given a standing allowance for a larger model (a dollar cap per run), or is every use of one asked?
8. May a secret ever be filled into code that runs, if the sandbox has no network and the output is redacted?
9. Is a backstop depth for spawn chains wanted anyway, even though the budget and count already bound a run?
10. Is the person's own For You room-style view (who works on what, who talks to whom) worth a screen, or only the roster?
