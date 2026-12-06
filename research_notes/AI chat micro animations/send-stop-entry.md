# Send, Stop & Message Entry Micro Animations in AI Chat

## Composer behaviors: autogrow, focus ring, submit morph, disabled states, Enter vs Shift+Enter

### Takeaway
The current React standard (ai-elements `PromptInput`) is an auto-resizing textarea + status-driven submit button (`ready`/`streaming` + `disabled={!text}`), with Enter-to-send / Shift+Enter-for-newline as the documented keyboard contract.

### Cited Findings
- `PromptInput` feature list includes "Auto-resizing textarea that adjusts height based on content", "Configurable min/max height for the textarea", and "Support for keyboard shortcuts (Enter to submit, Shift+Enter for new line)" — [Source](https://elements.ai-sdk.dev/components/prompt-input)
- `PromptInput` feature list includes "Automatic submit button icons based on status" and `PromptInputSubmit` takes a `status: ChatStatus` prop ("Current chat status to determine button icon (submitted, streaming, error)") — [Source](https://elements.ai-sdk.dev/components/prompt-input)
- Canonical usage pattern is `<PromptInputSubmit status={status === "streaming" ? "streaming" : "ready"} disabled={!input.trim()} />` with `status` from `useChat()`, and alternate academy pattern disables the whole input while loading (`disabled={isLoading}` where `isLoading = status === "streaming" || status === "submitted"`) — [Source](https://elements.ai-sdk.dev/components/conversation)
- Submit guard pattern checks both text and attachments before sending: `if (!(hasText || hasAttachments)) return;` then `sendMessage(...)` + `setText("")` — form "automatically resets on submit" — [Source](https://elements.ai-sdk.dev/components/prompt-input)
- Submit button supports absolute positioning inside the composer (`className="absolute bottom-1 right-1"` with `pr-12` on the textarea) and a footer/tools variant (`PromptInputFooter` + `PromptInputTools`), i.e. arrow-button bottom-right is the stock layout, not a custom overlay — [Source](https://elements.ai-sdk.dev/components/conversation)

### Inferences
- The status-driven icon swap (arrow-up in `ready` → square/stop in `streaming`/`submitted`) is the component-level morph to implement; no crossfade animation is built into ai-elements itself, so the morph animation (icon crossfade/scale) must be added by the app, typically by keying the icon on `status`.
- Disabled-state logic should be input-emptiness (`!text.trim()`), not only loading-state, to prevent empty sends while still allowing stop during streaming.

### Gaps
- I found no reliable primary source specifying exact autogrow max-height values, focus-ring token values, or the precise arrow→square morph animation (scale/fade timing) used by ChatGPT/Claude; ai-elements docs state the behavior but not the animation values.

## Message entry: slide/fade on send, optimistic bubble, streaming word/char fade, auto-scroll + scroll-to-bottom

### Takeaway
Best current practice is: optimistic user bubble on submit, per-word fade/blur streaming animation at ~150–250ms `ease-out`, and sticky-bottom auto-scroll with a scroll button that only appears when not at bottom.

### Cited Findings
- `Conversation` "wraps messages and automatically scrolls to the bottom" with "a scroll button that appears when not at the bottom", plus "Smooth scrolling behavior with configurable animation" — [Source](https://elements.ai-sdk.dev/components/conversation)
- Underlying mechanism is StickToBottom: `Conversation` accepts `contextRef`/`instance` of `StickToBottomContext`/`StickToBottomInstance` and `ConversationContent` supports render-prop access to that context — [Source](https://elements.ai-sdk.dev/components/conversation)
- Stock composition is `<Conversation><ConversationContent>{messages.map(...)}</ConversationContent><ConversationScrollButton /></Conversation>` — scroll button is a sibling overlay inside `Conversation`, not inside the message list — [Source](https://elements.ai-sdk.dev/components/conversation)
- Streamdown (the streaming-markdown renderer used with AI SDK) animates "per-word" by default: splits text nodes into `<span data-sd-animate>` elements; "React's reconciliation ensures only newly-mounted spans trigger the CSS animation" and default duration is 150ms — [Source](https://streamdown.ai/docs/animation)
- Built-in streaming animations are `fadeIn` (default, opacity only), `blurIn` (opacity + blur-to-sharp, "works well with fast-streaming models where many tokens arrive at once"), and `slideUp` ("words fade in while sliding up 4px") — [Source](https://streamdown.ai/docs/animation)
- Streaming animation config object: `{ animation: "blurIn", duration: 200, easing: "ease-out", sep: "word" }` with defaults `duration: 150`, `easing: "ease"`, `sep: "word"`; `sep: "char"` gives a typewriter-like effect but "generates more DOM nodes. Use it sparingly." — [Source](https://streamdown.ai/docs/animation)
- Animation is gated by `isAnimating={status === "streaming"}`; "When `false`, the animate plugin is excluded from the rehype pipeline entirely, so completed messages render as plain text with no extra `<span>` wrappers" i.e. zero DOM overhead on completed messages — [Source](https://streamdown.ai/docs/animation)
- Fenced code blocks (`pre`), `svg`, `math`, `annotation` are skipped by the animation splitter; inline `code` **is** animated with surrounding prose — [Source](https://streamdown.ai/docs/animation)
- `styles.css` ships `[data-sd-animate] { animation: var(--sd-animation, sd-fadeIn) var(--sd-duration, 150ms) var(--sd-easing, ease) both; }` — `both` fill mode so batched token arrivals "start invisible and end visible" — [Source](https://streamdown.ai/docs/animation)
- Prompt-kit `ResponseStream` documents the same two-mode pattern: `mode: "fade" | "typewriter"`, with fade revealing "text word by word" and `fadeDuration` override — [Source](https://www.prompt-kit.com/docs/response-stream)
- LibreChat ships the same idea as a user setting: "Smooth streaming text (fade in new words)" toggle under Settings > Chat > Messages — [Source](https://www.librechat.ai/docs/features/smooth_streaming)

### Inferences
- Optimistic user bubble = render `sendMessage({text})` result immediately (ai-elements examples clear input right after `sendMessage`), and entry animation should be a short fade/slide on the bubble mount (AnimatePresence `initial/animate`), not a streaming word animation — streaming animation is assistant-only.
- Sticky-bottom contract: auto-scroll only while already at bottom; user scroll-up breaks stickiness and reveals `ConversationScrollButton`; new tokens must not yank the viewport while reading history.

### Gaps
- I found no reliable source quantifying the user-bubble entry animation (exact translate/fade values in ChatGPT/Claude); per-word assistant streaming is well documented, user-bubble entry is not.

## Stop / regenerate / edit / retry affordances: timing, placement, icon morphs, confirmation

### Takeaway
Stop replaces/is the submit button during streaming; retry/regenerate/edit are distinct per-response actions anchored to a message id — Retry = failed operation recovery, Regenerate = deliberate new variant of a completed response, Edit = change the request (branching implications). No confirmation for stop; none documented for retry/regenerate either, but destructive history effects (branch loss) must be disclosed.

### Cited Findings
- `PromptInputSubmit` icon is driven by `status` (`submitted, streaming, error`), i.e. the same button slot becomes the stop affordance during generation; academy pattern derives `isLoading = status === "streaming" || status === "submitted"` and disables input/submit around it — [Source](https://elements.ai-sdk.dev/components/prompt-input)
- "Retry usually asks the product to attempt an operation that failed. Regenerate asks for a new output from a request that already produced a result" — do not use them interchangeably — [Source](https://screensdesign.com/articles/ai-chat-retry-regenerate-response-ux/)
- "Use Retry when the person can reasonably expect the same request to be attempted again" (recovery); "Use Regenerate or Try another answer for a deliberate new variant" and "If it consumes a fresh allowance, show that before commitment" — [Source](https://screensdesign.com/articles/ai-chat-retry-regenerate-response-ux/)
- "Anchor the action to a stable message or result identifier rather than the latest row in the viewport" and "Avoid a floating global Regenerate button whose meaning changes as new messages appear" — [Source](https://screensdesign.com/articles/ai-chat-retry-regenerate-response-ux/)
- "Editing a user prompt deserves a different interaction from regenerating an answer. Show the editable request and explain the effect on later conversation"; "If editing an earlier request removes subsequent messages, disclose that consequence before applying it" — [Source](https://screensdesign.com/articles/ai-chat-retry-regenerate-response-ux/)
- Canonical ai-elements pattern shows `MessageActions` with `Retry` (`RefreshCcwIcon`) + `Copy` rendered only under the last assistant message (`message.role === "assistant" && isLastMessage`) — [Source](https://elements.ai-sdk.dev/components/message)
- "Preserve the request and the earlier output so the person can compare rather than lose evidence"; "Preserve the previous answer during a failed regeneration, and show the failure beside the attempted version rather than replacing a usable response with a blank error" — [Source](https://screensdesign.com/articles/ai-chat-retry-regenerate-response-ux/)
- Pending-generation guidance: "A pending generation can show Cancel if cancellation is supported, but explain whether it stops computation, stops delivery or only leaves the screen" — [Source](https://screensdesign.com/articles/ai-chat-retry-regenerate-response-ux/)
- Community evidence of the ChatGPT convention: "When ChatGPT is replying there's a 'Stop generating' button. When it's done the button turns into 'Regenerate Response'" — [Source](https://www.reddit.com/r/ChatGPT/comments/12hslb4/is_the_regenerate_response_button_missing_for/)

### Inferences
- Stop = in-composer, immediate, no confirmation (it preserves a labeled partial, it does not destroy history). Regenerate/retry = per-message row actions appearing after completion/failure, no confirmation for the generation itself, but a pre-commit disclosure is needed when the action will fork/drop downstream messages or consume quota.
- Icon morph to implement: submit arrow → stop square keyed on `status`; regenerate affordance is a separate `RefreshCcw`-style row action, not a second morph of the composer button.

### Gaps
- I found no reliable spec for whether stop/regenerate icons animate (crossfade vs. instant swap) in ChatGPT/Claude web, nor for exact "when it appears" timing (e.g. only-last-message vs. hover-reveal on all assistant messages).

## Button feedback: hover, active scale, tooltips, keyboard shortcuts, mobile press

### Takeaway
ai-elements bakes tooltips-with-shortcut-hints into composer buttons; press feedback (`whileTap={{ scale: 0.95 }}`-style) and tooltips are the documented micro-feedback layer, but exact hover/active tokens come from the shadcn Button base, not the chat docs.

### Cited Findings
- `PromptInputButton` accepts `tooltip: string | { content; shortcut?; side? }` — examples: `tooltip="Search the web"`, `tooltip={{ content: "Search", shortcut: "⌘K" }}`, `tooltip={{ content: "Search", side: "bottom" }}` — [Source](https://elements.ai-sdk.dev/components/prompt-input)
- Motion (the animation library used with React chat UIs) documents `whileTap={{ scale: 0.95 }}` as the canonical press-scale pattern on buttons — [Source](https://motion.dev/examples/react-animate-presence-modes)
- Motion exit/enter convention for icon swaps is `AnimatePresence` with `initial={{ opacity: 0, scale: 0.6 }}`, `animate={{ opacity: 1, scale: 1 }}`, `exit={{ opacity: 0, scale: 0.8 }}`, `transition: { duration: 0.3 }` — directly applicable to send↔stop icon morphs — [Source](https://motion.dev/examples/react-animate-presence-modes)
- AnimatePresence supports `mode="sync" | "wait" | "popLayout"`; `wait` = sequential exit-then-enter for icon swaps, `popLayout` = instant reflow for list items — [Source](https://motion.dev/docs/react-animate-presence)

### Inferences
- Recommended mapping: tooltip + shortcut hint on hover-capable devices; `whileTap scale ~0.95–0.97` for press (haptic-like visual on mobile where hover/tooltips don't exist); `AnimatePresence mode="wait"` (or `sync` for faster feel) keyed by `status` for the arrow↔square morph.
- Keyboard shortcut hints belong in the tooltip (`⌘K`-style `shortcut` slot), not as separate visible labels, matching the `PromptInputButton` API.

### Gaps
- I found no reliable source for mobile haptic (navigator.vibrate) usage on send/stop in major AI chat web apps, nor for exact hover/active color tokens — those inherit from the app's shadcn theme, not a chat-specific spec.

## Durations / easings: what feels right and what to avoid

### Takeaway
150ms `ease-out` word-fade is the validated default for streaming text (up to 200–300ms for fast models); 200–300ms (~0.3s) scale/opacity for icon and message mounts. Avoid character-level animation, long durations, and motion on code blocks.

### Cited Findings
- Streamdown defaults: `duration: 150ms`, `easing: "ease"`, `animation: "fadeIn"`, `sep: "word"` — [Source](https://streamdown.ai/docs/animation)
- Fast-model guidance: "Use `blurIn`", "Increase duration slightly to 200-300ms", "Consider `ease-out` easing for a more natural deceleration" — [Source](https://streamdown.ai/docs/animation)
- Motion chat-grade icon/list transition reference uses `transition: { duration: 0.3 }` with `defaultEase = [0.26, 0.02, 0.23, 0.94]`-style curves — [Source](https://motion.dev/examples/react-animate-presence-modes)
- Reduced-motion contract: `styles.css` "respects the `prefers-reduced-motion: reduce` media query. When a user has asked ... every animated span falls back to the opacity-only `fadeIn` keyframes, so `slideUp` and `blurIn` no longer move or blur"; override with `@media (prefers-reduced-motion: reduce) { [data-sd-animate] { animation: none; } }` to disable entirely — [Source](https://streamdown.ai/docs/animation)
- Anti-patterns documented: `sep: "char"` "generates more DOM nodes. Use it sparingly" (typewriter-char cost); animation skips `pre`/`svg`/`math` "to avoid breaking their layout" — i.e. never animate fenced/shiki code blocks per-token — [Source](https://streamdown.ai/docs/animation)
- FlowToken (third-party streaming-animation library for AI SDK) exposes the same knob ranges: `animation="fadeIn"`, `animationDuration="0.5s"`, `animationTimingFunction="ease-in-out"` — 0.5s is the upper bound seen in the wild, above the Streamdown-recommended range — [Source](https://github.com/Ephibbs/flowtoken)

### Inferences
- Sweet spot: word-level `fadeIn`/`blurIn`, 150ms default → 200–250ms `ease-out` for fast/bursty models; `slideUp` (4px) only for slow models or marketing surfaces since vertical motion per word gets busy at high token rates.
- Avoid: >300ms streaming fades (text feels laggy behind tokens), char-level animation on long markdown (DOM + layout cost), animating completed messages (strip spans when `!isAnimating`), layout-animating the scroll container per token (use sticky-bottom smooth scroll instead), and ignoring `prefers-reduced-motion`.

### Gaps
- I found no controlled-study source proving 150–300ms is "optimal" for AI chat specifically; the numbers come from library defaults and practitioner guidance (Streamdown, Motion examples), not from published ChatGPT/Claude timing specs.
