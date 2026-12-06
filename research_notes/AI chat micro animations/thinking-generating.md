# Thinking / Generating Micro-animations in AI Chat

## What states exist: sending, waiting for first token, streaming, tool use, reasoning, retry?

### Takeaway
The canonical web-chat state machine is submitted → streaming → ready | error, with tool-call, reasoning, stop, and regenerate layered on top; leading implementations name each sub-state in the UI rather than reusing one generic spinner.

### Cited Findings
- Vercel AI SDK `useChat` exposes exactly four statuses: `submitted` (message sent, awaiting first chunk), `streaming` (chunks arriving), `ready` (complete, new input allowed), `error` (request failed) — [Source](https://sdk.vercel.ai/docs/ai-sdk-ui/chatbot)
- Recommended status-driven UI: show a spinner on `submitted`, a Stop button during `submitted`/`streaming`, and a Retry/`regenerate()` button on `error` or after `ready` — [Source](https://sdk.vercel.ai/docs/ai-sdk-ui/chatbot)
- `stop()` aborts the in-flight fetch; `regenerate()` re-sends the last user message; both are gated on status (`stop` only while submitted/streaming, `regenerate` only while ready/error) — [Source](https://sdk.vercel.ai/docs/ai-sdk-ui/chatbot)
- AI SDK message `parts` discriminate text, reasoning (`part.type === 'reasoning'` with `.text`), tool invocations/results, sources (`source-url`, `source-document`), and files, so each state gets its own renderer — [Source](https://sdk.vercel.ai/docs/ai-sdk-ui/chatbot)
- Reasoning is forwarded with `sendReasoning: true` (`toUIMessageStream`) and rendered from consolidated `reasoning` parts; interruption flags (`isAbort`, `isDisconnect`, `isError`) arrive via `onFinish` — [Source](https://sdk.vercel.ai/docs/ai-sdk-ui/chatbot)
- The full lifecycle decomposes into waiting (typing indicator covers time-to-first-token, typically 1–4s), streaming (live tokens + Stop), and completed (citations, copy, regenerate) phases — [Source](https://ai-tldr.dev/learn/building-ai-apps/ai-ux-patterns/chatbot-ux-patterns)
- Streaming errors need an explicit truncation notice ("Response interrupted — retry?") rather than a silently frozen half-reply; rate-limit (429), network, policy-block, and context-overflow each get distinct copy plus recovery (backoff/countdown, Retry preserving the draft, rephrase link, new-chat/summarise) — [Source](https://ai-tldr.dev/learn/building-ai-apps/ai-ux-patterns/chatbot-ux-patterns)
- Multi-step work gets a status label alongside the dots — e.g. "Thinking…", "Searching…", "Generating…" — when the model does tool calls or retrieval — [Source](https://ai-tldr.dev/learn/building-ai-apps/ai-ux-patterns/chatbot-ux-patterns)
- AI Elements splits agentic turns into `Reasoning`, `Tool`, and plan steps built on a shared `Trace` primitive, with `Chain of Thought` for discrete labeled steps vs `Reasoning` for one continuous thinking block — [Source](https://ai-sdk.dev/elements/components/reasoning)

### Inferences
- TTFT wait, active streaming, tool/reasoning progress, stopped/interrupted, and failed/retryable are five distinct states that should never share one indicator.
- Reasoning content is a first-class stream part (parallel to text and tool parts), so the "thinking" phase can overlap streaming rather than strictly preceding it.

### Gaps
- No reliable source found quantifying typical durations of each sub-state (TTFT vs tool-call vs reasoning) across production chat apps.

## What visuals: spinner vs typing dots vs shimmer vs skeleton vs streaming text vs status line?

### Takeaway
Dots own the pre-first-token gap, streaming text with a cursor owns the generation phase, shimmer labels and status lines own reasoning/tool progress, and spinners are demoted to a fallback — skeletons are for page-shaped content, not chat turns.

### Cited Findings
- Typing indicator = three animated dots in a bubble, shown while `isWaiting && !isStreaming`, hidden the moment the first token arrives, with `role="status"` + `aria-label="AI is typing"` — [Source](https://ai-tldr.dev/learn/building-ai-apps/ai-ux-patterns/chatbot-ux-patterns)
- Three chat-native CSS patterns with copy-paste code: (1) three pulsing dots (opacity/transform only, staggered 0.15s delays over a 1.2s loop), (2) shimmer sweep across a real "Thinking…" text label (250%-wide gradient, `background-clip: text`), (3) block blinking cursor (`steps(1,end)` 1s blink, `0.55ch` wide, always in layout so only opacity changes) — [Source](https://parallelstudio.co/blog/ai-thinking-indicator-chat-loading-animation)
- Dots animate only compositor-friendly properties (opacity, transform) so they move without triggering layout; shimmer repaints text each frame and is fine for one label but dots scale better in bulk — [Source](https://parallelstudio.co/blog/ai-thinking-indicator-chat-loading-animation)
- Cursor is drawn with `background`, not a text character, so it stays out of copied text and (with `aria-hidden="true"`) out of the accessibility tree — [Source](https://parallelstudio.co/blog/ai-thinking-indicator-chat-loading-animation)
- Streaming text effect = word-by-word reveal (a word fades in over ~0.2–0.3s) with a blinking caret that disappears when done; one analysis clocked ~2 chars/9ms (~222 chars/s) with linear pacing, another recommends 1–3 words per 55–110ms chunk (15–25 words/s) — [Source](https://21st.dev/@elements-/components/streaming-text); [Source](https://vawe.dev/easing/text-streaming)
- "StreamingText" components render tokens with blur-to-sharp word fade plus accent caret, simulating typewriter output — [Source](https://mellowui.com/components/streaming-text.md)
- Skeleton screens cut perceived load ~10–22% (up to 30–40% claimed by vendors) vs spinners by giving "spatial anchors" — but only when the skeleton matches the final layout; a chat bubble's shape is unknown before tokens arrive, so dots/status lines beat skeletons for the thinking gap — [Source](https://uxgoodpatterns.com/example/skeleton-loading); [Source](https://highfivestudio.co/posts/skeleton-screens-beat-spinners-by-22-on-perceived-load); [Source](https://builtux.com/skeleton-screens-vs-spinners-perceived-performance-ux)
- AI Elements `Reasoning` auto-opens while `isStreaming`, shows a pulsing indicator, then collapses and displays thinking duration when done; `getThinkingMessage(isStreaming, duration)` customizes the label ("Thinking…" → "Thought for Ns") — [Source](https://ai-sdk.dev/elements/components/reasoning)
- Use `Reasoning` for one continuous thinking block (DeepSeek R1, Claude extended thinking) vs `Chain of Thought` for discrete labeled steps (search queries, tool calls) — [Source](https://ai-sdk.dev/elements/components/reasoning)
- Buffered markdown rendering: re-parse the full accumulated string per chunk (e.g. via `react-markdown`/Streamdown) instead of rendering each chunk in isolation, since fences and bold markers span chunks — [Source](https://ai-tldr.dev/learn/building-ai-apps/ai-ux-patterns/chatbot-ux-patterns)

### Inferences
- Current consensus stack: dots (TTFT) → streaming text + cursor (generation) → collapsible "Thought for Ns" (reasoning) + tool step rows, with plain spinners only as a generic fallback.
- Shimmer labels are the preferred "reasoning" signifier where dots feel too cartoonish; they double as real text for screen readers.

### Gaps
- No controlled study found directly comparing dots vs shimmer vs spinner specifically inside AI chat (perceived-performance numbers come from page/card loading, extrapolated to chat).

## What timing rules avoid flicker (e.g. delay spinner 300–500ms, skeleton, minimum duration)?

### Takeaway
Delay showing any indicator ~200–300ms, keep it visible a minimum ~300–500ms once shown, and batch stream renders to one frame — these three rules eliminate virtually all chat flicker.

### Cited Findings
- Recommended `ms` values: 100–300ms delay for most UI (hides indicators on fast responses, shows them on slow ones), 500ms+ for heavier placeholders — [Source](https://suspensive.org/en/docs/react/Delay)
- UX rule of thumb: "what appears after 300ms stays at least 500ms — write one helper and use it everywhere"; a spinner living only ~80ms reads as flicker, not feedback — [Source](https://vibedesign.tips/017-loading-states); [Source](https://movin.design/blog/what-makes-a-loading-state-feel-fast)
- React Suspense guidance: if loading takes < ~300ms show nothing at all; beyond that show the fallback — avoids "pending flash" — [Source](https://epicreact.dev/workshops/react-suspense/pending-flash)
- Concrete pattern: `const showSkeleton = useDelayedFlag(isLoading, 300)` — the 300ms window swallows most fast responses — [Source](https://72technologies.com/blog/skeleton-screens-vs-spinners-loading-patterns)
- Prefer delaying the indicator itself over imposing a minimum display time that artificially lengthens waits — [Source](https://ux.stackexchange.com/questions/104606/should-a-loading-text-or-spinner-have-a-minimum-time-on-screen)
- Streaming render discipline: buffer incoming chars and flush once per `requestAnimationFrame` (single `rafQueued` flag), append into a live text node instead of rebuilding `innerHTML` per tick — fixes layout shift and cursor flicker at fast stream speeds; `useChat({ throttle: 50 })` offers the same batching built-in — [Source](https://smashingmagazine.com/2026/05/designing-stable-interfaces-streaming-content); [Source](https://sdk.vercel.ai/docs/ai-sdk-ui/chatbot)
- Auto-scroll only while the user is pinned to the bottom (gap threshold ~60px, else `userScrolled = true` pauses follow); reset the flag on each new stream so one old scroll doesn't silently disable follow — [Source](https://smashingmagazine.com/2026/05/designing-stable-interfaces-streaming-content)
- Stop handling must clear the pending RAF buffer, remove the cursor, append a "response stopped" label, and swap Stop → Retry; sending mid-stream must first cancel the old loop or two streams interleave characters — [Source](https://smashingmagazine.com/2026/05/designing-stable-interfaces-streaming-content)

### Inferences
- For chat: delay dots ~200–300ms after send; swap dots→streaming text on first token with no minimum; if a shimmer/status label did appear, hold it ≥300ms before replacing to avoid a flash.
- Throttle/DOM-append discipline matters more than indicator choice at high token rates — unbatched per-char renders are the dominant flicker source.

### Gaps
- No vendor-published TTFT delay thresholds found (exact ms ChatGPT/Claude/Gemini wait before showing "Thinking"); values above are community/UX-authority consensus, not vendor specs.

## What do ChatGPT, Claude, Gemini, Copilot do for thinking/reasoning display?

### Takeaway
All five major assistants converge on the same compromise: terse live progress while thinking, then a collapsed, expandable summary afterward — differing mainly in how much raw chain-of-thought they leak.

### Cited Findings
- ChatGPT (o3-mini): flashing/changing text labels signal progress; short reasoning stays visible during the run, then collapses — user must expand for detail; judged "unobtrusive but potentially opaque" — [Source](https://www.digestibleux.com/p/how-ai-models-show-their-reasoning)
- Claude 3.7 Sonnet: animated icon + dynamic text label + elapsed-time counter; reasoning expandable but affordance is subtle; reasoning pane separately scrollable and bulleted/structured; minimal transparency by default — [Source](https://www.digestibleux.com/p/how-ai-models-show-their-reasoning)
- Claude (current docs): with thinking enabled shows a "Thinking" indicator with a live timer plus an expandable "Thinking" section above the response — [Source](https://support.claude.com/en/articles/8664678-change-the-model-effort-and-thinking-settings)
- Grok 3: scrolling raw reasoning snippets + timer + animated icon while thinking; collapses when done with a clear expand affordance; very long, often redundant/unstructured — manages perceived wait ("elevator mirror effect") at the cost of overload — [Source](https://www.digestibleux.com/p/how-ai-models-show-their-reasoning)
- DeepSeek R1: continuously generated full chain-of-thought scrolling downward with "Thinking..." label + throbber; maximum transparency, unstructured and overwhelming — [Source](https://www.digestibleux.com/p/how-ai-models-show-their-reasoning)
- Gemini 2.0 Flash Thinking: continuously generated reasoning with throbber + "Thinking..." label, user-paced manual scroll, structured bullets/numbers; hardest to tell when thinking ends — [Source](https://www.digestibleux.com/p/how-ai-models-show-their-reasoning)
- Cross-vendor norm: Claude, Gemini, v0, Retool AI all show thinking traces collapsed by default (Claude: collapsible "Thought process"); more transparency ≠ better UX — the right balance builds trust without cognitive load — [Source](https://northbase.design/patterns/ai-output); [Source](https://www.digestibleux.com/p/how-ai-models-show-their-reasoning)
- API precedent: OpenAI reasoning summaries emit terse progress lines ("Weighing two caching strategies", "Tracing the invalidation path") rather than raw thoughts — [Source](https://aicssanimations.com/guides/ai-thinking-animation-examples)

### Inferences
- The de-facto pattern to copy: live one-line status + elapsed timer while thinking; auto-collapse to "Thought for Ns" with expand-on-demand after; never stream raw unredacted chain-of-thought as the primary surface.
- Gemini/Copilot search-grounded answers follow the same shape with tool-flavored labels ("Searching…", "Using search"), consistent with the status-label guidance.

### Gaps
- Could not verify current GitHub Copilot chat's exact thinking/status-line copy from a primary source; its behavior was inferred from the shared status-label pattern, not a Copilot teardown.
- Vendor UIs change frequently; the DigestibleUX teardown is dated March 2025 — newer "Thinking renamer"-style extensions confirm the indicator persists but details may have shifted.

## Accessibility: prefers-reduced-motion, aria-live/busy, screen reader announcements?

### Takeaway
Announce state changes once through a dedicated polite live region — never put `aria-live` on the token stream itself; freeze animation under `prefers-reduced-motion` and render the full response instantly.

### Cited Findings
- Core anti-pattern: `aria-live` on the node receiving tokens makes screen readers stutter through every partial update ("The quick bro… brown fo…"); instead stream into a silent visible node and announce once on completion — [Source](https://accessibility.build/guides/accessible-ai-chat)
- Canonical structure: transcript = plain list or `role="log"` appended with whole messages (NOT a live token stream) + separate visually-hidden `aria-live="polite"` status region (`"Assistant is responding"` → `"Response complete"`); focus stays in the composer; optional "Go to latest response" button — [Source](https://accessibility.build/guides/accessible-ai-chat)
- `aria-live="polite"` for responding/complete/copied; `assertive` reserved for errors that halt the conversation; repeated identical announcements need clear-then-set on the next tick — [Source](https://accessibility.build/guides/accessible-ai-chat)
- Typing dots are purely visual: mark glyphs `aria-hidden="true"`, announce via container `role="status"` + `aria-live="polite"` + `aria-busy="true"` while pending; shimmer "Thinking…" is real text so it needs no hidden copy; sender must be in markup (`sr-only` "You said:"/"Assistant said:") — [Source](https://parallelstudio.co/blog/ai-thinking-indicator-chat-loading-animation); [Source](https://accessibility.build/guides/accessible-ai-chat)
- `role="log"` carries implicit polite + `aria-relevant="additions"`; pairing it with token-streaming reintroduces the flood — either append whole messages or keep the log non-live and drive a separate status region, not both — [Source](https://accessibility.build/guides/accessible-ai-chat)
- Reduced motion: freeze all three indicators (dots → steady opacity, shimmer → plain grey text, cursor → steady block) via `@media (prefers-reduced-motion: reduce)`; best practice for streaming is skipping the typewriter entirely and rendering the full response at once — [Source](https://parallelstudio.co/blog/ai-thinking-indicator-chat-loading-animation); [Source](https://smashingmagazine.com/2026/05/designing-stable-interfaces-streaming-content)
- Stop/Retry/copy/regenerate must be real named focusable buttons (`aria-label="Stop generating"`, `"Retry: <truncated question>"`), reachable by keyboard (not hover-only), with visible `:focus-visible` rings; Stop must stay in tab order the whole stream; confirm Copy in the live region, not just an icon swap — [Source](https://accessibility.build/guides/accessible-ai-chat); [Source](https://smashingmagazine.com/2026/05/designing-stable-interfaces-streaming-content)
- Blinking cursor counts as flashing content: `aria-hidden="true"` + `animation: none` under reduced motion — [Source](https://smashingmagazine.com/2026/05/designing-stable-interfaces-streaming-content)
- Keep the live-region wrapper permanently mounted and mutate its contents (mounting it at announcement time gets missed by some screen readers); test with NVDA/JAWS/VoiceOver, not just DevTools a11y tree — [Source](https://parallelstudio.co/blog/ai-thinking-indicator-chat-loading-animation); [Source](https://smashingmagazine.com/2026/05/designing-stable-interfaces-streaming-content)

### Inferences
- Minimum shippable a11y spine: labeled composer, keyboard-reachable Stop, non-live transcript with named speakers, one polite status region, semantic Markdown rendering (headings/lists/code/tables), sanitized HTML.
- Reduced-motion users should get zero token animation (instant full render) plus static indicators — not merely slower animation.

### Gaps
- No consensus found on whether to announce the full short reply vs "Response complete" for long replies — guidance varies (full text for short, cue for long) with no agreed length threshold.
