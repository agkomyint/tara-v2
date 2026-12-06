# Background work & feedback micro animations in AI chat

## Background/continuation cues: "runs in background", notification dot, unseen badge, tab title update, toast on completion?

### Takeaway
Detached background execution needs a persistent, always-visible progress surface (nav pill + task list) that distinguishes "working" from "waiting on you", plus a completion summary with one-click reopen — not just a toast, tab-title tweak, or badge.

### Cited Findings
- Delegated tasks should run detached from the chat view; a persistent pill in the nav shows the count of running tasks and turns amber and swaps its icon to a question mark when one needs input, opening a task list with ledgers on click — [Source](https://www.setproduct.com/blog/ai-agent-ui-design-patterns)
- Background agents decouple the session from the foreground UI (remote VM, queued worker, or local process); background UX needs persistent status, push or in-app notification on completion, a readable summary, and one-click open, not "come back and guess if it finished" — [Source](https://aiuxplayground.com/glossary/background-agent)
- Common background-agent mistakes are jobs with no cancel or time cap, completion with no summary (user must re-read the whole chat), and foreground/background agents conflicting on the same repo without warning — [Source](https://aiuxplayground.com/glossary/background-agent)
- The design rule for multi-step status is "post once, update in place": post a status card when the task begins, update that card as state changes, and never post a new top-level message unless the task completed and deserves a fresh notification; per-step messages cause flood and notification fatigue — [Source](https://zylos.ai/research/2026-07-01-im-native-agent-interaction-task-status-structured-output)
- A "Background progress pill" is listed as a core design-system primitive: a compact nav element with a count, a working state and a needs-attention state, visible on every screen — [Source](https://www.setproduct.com/blog/ai-agent-ui-design-patterns)
- Examples in production: Cursor background agents run remotely and list in a sidebar; GitHub Copilot coding agent writes its session log into the PR timeline; Devin posts updates to Slack; Manus notifies on completion — [Source](https://www.setproduct.com/blog/ai-agent-ui-design-patterns)
- When the user clicks a notification, the app should launch in the notification's context; if the action is a background task such as quick reply, the app should not launch — [Source](https://learn.microsoft.com/en-us/windows/apps/design/shell/tiles-and-notifications/toast-ux-guidance)
- A progress indicator reports the status of an ongoing task so the wait feels accounted for rather than broken; use it for uploads, syncs, and background jobs, showing how far along the task is and roughly how long is left with a short message about what is happening behind the bar — [Source](https://setproduct.com/blog/notifications-ui-design)
- Actionable notifications let users act from the notification itself (mark complete, snooze, reply) without opening the app, cutting friction — [Source](https://setproduct.com/blog/notifications-ui-design)
- Common web patterns for tab-level cues are inserting the update count into the page title (Facebook/Twitter/LinkedIn pattern) or drawing a badge on the favicon (Trello pattern, e.g. via Favico.js with position/animation/background-color options) — [Source](https://webdesign.tutsplus.com/how-to-display-update-notifications-in-the-browser-tab--cms-23458t)
- A production bug report shows the failure mode when this is missing: background-task completion re-invoked the assistant and wrote a new turn to the session, but the open chat stayed visually idle until reopened from history — i.e. persisted but never announced — [Source](https://github.com/zhukunpenglinyutong/jetbrains-cc-gui/issues/1305)
- Material snackbars inform users of a process an app performed or will perform, appear temporarily toward the bottom without interrupting flow, and only one may display at a time; consecutive snackbars queue one-at-a-time — [Source](https://www.getbook.com/en/book/material-design-3/components/snackbar/guidelines)

### Inferences
- For Tara (credit-based, tab-switching users): a toast alone is insufficient for long runs; ship a persistent pill/dot + unseen count plus a completion receipt (what changed, elapsed time, one-click jump). Tab-title count `(1)` and favicon dot are cheap additive cues, not replacements.
- The "working vs waiting-on-you" visual distinction is load-bearing: users returning after minutes must answer "what do you need from me" at a glance, otherwise a stall at minute 2 is discovered at minute 60.

### Gaps
- No reliable source found quantifying ideal toast duration or badge-count thresholds specifically for AI chat completion; Material generic guidance (4–10s, one-at-a-time) is the closest citable rule.
- No primary source found on browser Notification API opt-in rates for chat completion; noted as gap.

## Progress for long runs: subagent lists, tool call rows ("Used search, artifacts"), expandable reasoning, elapsed time?

### Takeaway
Show a live step ledger (pending/running/done/failed glyphs) with nested tool-call cards (tool, input, output, duration) collapsed to one line each, keep reasoning collapsed behind a one-line summary, and show elapsed time — never a fake percent bar on an unknown-length task.

### Cited Findings
- A vertical list of steps with status glyphs — pending (hollow circle), running (animated), done (check), failed (cross) — collapsing to one line each, with the running step pinned into view, fixes the "two-minute task feels frozen at 40 seconds" problem where users refresh or start duplicates — [Source](https://www.setproduct.com/blog/ai-agent-ui-design-patterns)
- Every external action becomes a tool-call card: tool name, input, output (truncated, expandable), duration and status, nested inside its ledger step; identical consecutive calls collapse into one card with a count — [Source](https://www.setproduct.com/blog/ai-agent-ui-design-patterns)
- Put the duration on the card: a 40-second `npm install` reads as the agent thinking unless the card says "40s" and names the command — [Source](https://www.setproduct.com/blog/ai-agent-ui-design-patterns)
- Reasoning disclosure is a collapsed "Thinking" section per step, closed by default with a one-line summary visible; if it changed the world it is a tool-call card, if it changed the agent's mind it is reasoning — [Source](https://www.setproduct.com/blog/ai-agent-ui-design-patterns)
- Never put a decision the user must act on inside the collapsed reasoning section; a skipped step belongs in the ledger in the open — [Source](https://www.setproduct.com/blog/ai-agent-ui-design-patterns)
- Agent progress should summarise each step in a short past-tense line, collapse details by default, show what changed and how long it took, pause clearly when input is needed, and report what it could not do — [Source](https://www.saasframe.io/patterns/agent-progress)
- Report meaningful state changes (started, waiting for approval, step finished, finished, failed) with a step count and plain-language label, and hide tool calls and internal steps behind a "Show details" link — [Source](https://www.orbix.studio/blogs/ai-agent-design)
- During execution, completed steps show a checkmark while the active step pulses with a progress indicator; upcoming steps stay editable even after execution starts — [Source](https://fuselabcreative.com/ui-design-for-ai-agents)
- The architectural fix is separating the conversation thread (goals, inputs) from a dedicated activity panel (autonomous work in progress); combining both into one stream fails as both conversation and tracker — [Source](https://www.fuselabcreative.com/ui-design-for-ai-agents)
- Fake progress is an anti-pattern: a percent bar on a task of unknown length that hits 90% in 10 seconds then sits for 3 minutes; an honest "step 4 of an unknown number, 2m 10s elapsed" costs less, and percentages are reserved for tasks with a known denominator — [Source](https://www.setproduct.com/blog/ai-agent-ui-design-patterns)
- Use actual tool events and task status for what happened and next; waiting-for-person, running, and failed are distinct states; keep detailed traces available for debugging without forcing everyone to read them; show an activity summary rather than raw model reasoning as a work log — [Source](https://www.affectui.com/guides/agent-ui-react)
- Vercel/Linear-style motion restraint reference: status changes use linear easing for progress indicators, transitions run ~150–250ms with ease-out, springs almost nowhere — [Source](https://www.designmd.co/blog/linear-vs-vercel-motion)

### Inferences
- For a credit-based product, the elapsed-time + per-step cost/framing ("step 3, 2m 10s, ~N credits") doubles as trust and billing transparency; a percent bar would actively erode trust because agent length is unknowable.
- One-line past-tense tool rows ("Searched docs", "Edited artifacts") with expandable I/O match both the ledger and card patterns and stay subtle.

### Gaps
- No controlled study found on optimal ledger density (one-line vs two-line rows) for chat-embedded vs side-panel layouts; guidance is expert-pattern consensus only.

## Errors/failure/retry: inline error styling, retry shake or lack thereof, offline/reconnect states?

### Takeaway
Style errors as inline chat messages (not modals), classify the failure with a human message plus one recovery action, never lose the prompt, never shake on retry; for offline, queue locally, mark pending at the message, auto-retry with a manual escape hatch, and announce what actually sent on reconnect.

### Cited Findings
- Errors should feel like a natural part of the conversation, styled as messages not modal dialogs: API/timeout/rate-limit errors show a retry button with the original message pre-filled, persistent failures suggest "try again in a moment" with a countdown, and the user's message is never lost — [Source](https://www.aiuxdesign.guide/guides/conversational-ui-guide/error-handling-and-fallback-design)
- Good error states have three parts — classification, human-readable message, recovery — with distinct handling per type: rate limit 429 ("too many requests", auto-retry with backoff or countdown), network/timeout ("couldn't reach the server", retry button, keep message in input), content-policy block ("I can't help with that", suggest rephrasing), context overflow ("conversation too long", start-new-chat button) — [Source](https://ai-tldr.dev/learn/building-ai-apps/ai-ux-patterns/chatbot-ux-patterns)
- For mid-stream failures, mark the message with a visible truncation notice ("Response interrupted — retry?") rather than silently leaving an unfinished reply; a half-finished code block with no explanation is worse than no reply — [Source](https://ai-tldr.dev/learn/building-ai-apps/ai-ux-patterns/chatbot-ux-patterns)
- Model the request lifecycle explicitly (idle, validating, sending, streaming, complete, interrupted, failed) so every state is distinguishable and every state has a user action, and the interface never goes silent — [Source](https://www.metacto.com/blogs/ai-chat-ux-patterns-production)
- Differentiate provider errors, policy blocks, context limits, and user-correctable issues; preserve prompt, settings, and visible state on retry/branch; offer a next-best action (retry, shorten input, switch model, continue manually) — [Source](https://uxpatterns.dev/patterns/ai-intelligence/ai-chat)
- Retry is a reliability tool (resend after API failure) while regenerate is a quality tool (new sample after a completed answer); both one-click but at different points — retry after an error state, regenerate after a successful but weak answer — [Source](https://ai-tldr.dev/learn/building-ai-apps/ai-ux-patterns/chatbot-ux-patterns)
- Specific error messages dramatically outperform generic ones: error with suggestion achieves ~89% task completion vs ~21% for generic errors in one cited comparison table — [Source](https://www.thrivewithai.live/blog/ai-ux-patterns-that-work)
- Offline actions that cannot complete should be marked at the point of use (queued message keeps its own pending mark), retrying should be automatic with a manual escape hatch, and the reconnect should be as visible as the disconnect, naming what got sent — [Source](https://vocab.design/offline-indicator)
- What the offline notice says matters: name what still works, what is queued and will send later, and how stale the visible data is — e.g. "Offline. Your last two edits will send when you reconnect" beats "Network error" — [Source](https://vocab.design/offline-indicator)
- Offline-first chat stores messages locally and syncs on reconnect (outbox + background sync, idempotency keys); the sent-while-offline message appears in history with an unsent/pending status and resends automatically — [Source](https://xiaoyunyang.github.io/post/the-design-behind-okcupids-offline-first-chat-app)
- A shipped reconnect pattern: transient history/live-subscription reads retry with backoff, a "Restoring…" indicator shows while recovering, no extra recovery notice appears above chat, cached transcript and draft stay available — [Source](https://docs.openclaw.ai/web/control-ui/offline-and-reconnect)
- Failed steps must stay visible in the ledger, marked failed, rather than being hidden; a ledger that only shows successes hides the audit story — [Source](https://www.setproduct.com/blog/ai-agent-ui-design-patterns)
- No evidence found in the surveyed chat-error sources for shake-on-retry as a recommended pattern; status glyphs (cross/failed), inline retry buttons, undo-to-last-successful-response, and countdowns are the documented mechanisms — [Source](https://ai-tldr.dev/learn/building-ai-apps/ai-ux-patterns/chatbot-ux-patterns); [Source](https://trigger.dev/docs/ai-chat/error-handling)

### Inferences
- For Tara: avoid shake animations on error/retry — nothing in chat-error literature recommends them, and shake implies user fault (wrong input) rather than system fault (provider/rate-limit/offline). Use a static inline error block + retry button + preserved draft.
- Keep failed tool steps in place with a cross glyph and one-click retry/undo; hiding them breaks the credit-trust story ("what did I pay for").

### Gaps
- No citable source found prescribing or proscribing shake specifically for AI chat retry; the "no shake" inference rests on absence across surveyed error-pattern libraries, not a direct prohibition.
- No reliable data found on ideal auto-retry backoff counts/delays for LLM chat (single vs exponential); sources agree on "auto-retry then user retry" without numbers.

## Success/delight: subtle check, confetti boundaries (when NOT to use), sound boundaries?

### Takeaway
Default to a subtle drawn check / count-up / settling card plus one line naming what happened; reserve confetti for rare, first-time, user-goal achievements (fire once, never replay, respect reduced-motion); default sound to off and let the OS/notification channel carry completion.

### Cited Findings
- Celebrations only work when they align with what the user wanted to do; a moment without context is just noise — do not celebrate company milestones, celebrate the user's progress — [Source](https://uxplanet.org/why-confetti-celebrations-backfire-and-how-to-make-them-work-be838a6e7b8b)
- A saved form is not a moment, a copied link is not a moment, and anything happening more than a handful of times is not a moment; firing on a repeated action turns delight into a tic — [Source](https://21st.dev/blog/react-confetti-components)
- Fire celebration once per achievement, not once per render; a celebration replaying on back-navigation is a bug that reads as mockery — [Source](https://21st.dev/blog/react-confetti-components)
- Full-screen bursts of moving objects are the clearest case for `prefers-reduced-motion`; there is no reduced version worth shipping — show the message and skip the animation entirely — [Source](https://21st.dev/blog/react-confetti-components)
- Alternatives that survive reduced-motion: a number counting up, a checkmark drawing itself, a card settling into place, or one line of copy naming what happened; the copy still works with motion off and often lands harder — [Source](https://21st.dev/blog/react-confetti-components)
- Confetti works when the animation is deserved; reducing effort matters more than surprise-and-delight, so remove friction first and A/B-test delight additions — [Source](https://uxdesign.cc/the-over-confetti-ing-of-digital-experiences-af523745db19)
- Two paths to delight exist — big expressive moments vs subtle craft — and the deciding factor is context and audience goals, not designer preference — [Source](https://valhead.com/2021/11/11/two-paths-to-surprise-and-delight)
- For "normal" (bank, SaaS, B2B) products tone is everything: a misplaced celebration looks childish; anchor celebrations in what users actually wanted to achieve — [Source](https://uxplanet.org/why-confetti-celebrations-backfire-and-how-to-make-them-work-be838a6e7b8b)
- Apple HIG defines notification haptics (success/warning/error) for task outcomes and reserves a distinct Notification haptic for something significant requiring attention, also played on incoming remote/local notifications; standard components play system haptics by default — [Source](https://apple.raintree.technology/topics/playing-haptics)
- System notification sound/haptic is user-controlled at OS level (Sounds & Haptics, per-app settings, silent-mode behavior), so in-page custom completion sounds duplicate a channel the user already governs — [Source](https://www.att.com/device-support/article/142301/apple/iphone-16)

### Inferences
- For a credit-based AI chat: never confetti a routine reply, credit deduction, or background completion; at most use a subtle success check on first artifact save / first background task completed, once per account, motion-safe.
- Sound: ship muted by default; rely on OS notification sound for background completion and offer an in-app toggle only if users request it. Custom "task done" chimes risk annoyance on repeated long runs.

### Gaps
- No controlled study found on confetti frequency thresholds in AI chat specifically; boundaries above are generalized from UX-teardown consensus.
- No source found on screen-reader announcement norms for success micro-animations in chat; `role="status"` polite announcement is documented for loading/streaming but not specifically for delight moments.

## Skeleton vs empty state vs placeholder for new chat and history loading?

### Takeaway
Skeleton means "content is coming", empty state means "there is nothing here, do this next" — they must look clearly different; render skeleton only while `historyStatus === 'loading'`, then swap to an empty state with composer ready plus suggested prompts, and never leave a skeleton pulsing over a truly empty list.

### Cited Findings
- A skeleton means content is coming (gray pulsing shapes holding layout); an empty state means there is nothing and says what to do about it (guidance + call to action); loading gets a skeleton, zero items get an empty state — [Source](https://namethatui.com/vs/empty-state-vs-skeleton)
- A loading state says work is in progress and content is coming; an empty state says there is genuinely nothing here yet and tells the user what to do — they must look clearly different or new users read "loading" as "nothing here" and conclude the product is broken, a common first-session drop-off contributor — [Source](https://kompassify.com/blog/loading-state-ux-guide)
- Skeleton loaders replace the empty state during fetching; showing a skeleton when no data will arrive creates a flicker (skeleton then empty) that reads as broken — signal loading only when data is expected — [Source](https://empire-ui.com/blog/tailwind-empty-state)
- When the request succeeds but returns zero results, transition the skeleton into an empty-result state ("No results found", "Nothing here yet") with context such as "Try adjusting your filters" — [Source](https://www.ramotion.com/blog/skeleton-loading-design)
- When a content request fails, replace the skeleton with an error state in the same container rather than leaving the shimmer — [Source](https://www.ramotion.com/blog/skeleton-loading-design)
- MUI X Chat: `ChatMessageSkeleton` renders animated shimmer lines (default 3 lines, last at 60% width to mimic message shape) for initial fetch or history pagination; empty conversation renders an empty message area with composer ready and optional suggested prompts ("Explain quantum computing", "Write a haiku") — [Source](https://mui.com/x/react-chat/display/loading-and-empty-states)
- MUI X Chat explicitly separates the two by status: render skeleton while `historyStatus === 'loading'`, render the empty state only once `'loaded'` with zero messages; `ChatBox` never shows its empty state during initial load — [Source](https://mui.com/x/react-chat/display/loading-and-empty-states)
- Skeleton containers must not expose shimmer to assistive tech: `aria-hidden="true"` on the skeleton, `aria-busy` on the swapping container, and a `role="status"` polite live announcement ("Loading messages…"); message lists use `role="log"`, streaming messages carry `aria-busy="true"`, shimmer pauses under `prefers-reduced-motion` — [Source](https://mui.com/x/react-chat/display/loading-and-empty-states)
- Skeletons must be wrapped `aria-hidden` and paired with an `aria-live` region announcing load progress/completion; spinners suit indeterminate waits under ~10s, progress bars/messages beyond that; never leave a frozen screen past ~2s without progress — [Source](https://www.uiuxatlas.com/lessons/interaction-design/system-states-loading-skeleton-empty-error-and-success)
- Empty, error, and loading are the three critical non-happy-path states: empty states need context + CTA, error states need human-readable message + fix, loading states manage time perception via skeleton/progress/spinner — [Source](https://atomicglue.co/glossary/empty-state-error-state-loading-state)

### Inferences
- For Tara new-chat: empty (not skeleton) with composer focused + 2–3 suggested prompts and recent/empty-history distinction; for history open: skeleton lines first, then messages or empty; for paginated scroll-up: small top-anchored skeleton, not a full-list shimmer.
- Keep Orbit/sidebar history rows out of the skeleton path: a per-chat skeleton in the message pane plus a quiet list shimmer avoids the "whole app is loading" feel.

### Gaps
- No chat-specific guidance found on skeleton line counts for multi-modal messages (tool cards, artifacts, images); the 2–5 line text heuristic is the only citable default.
