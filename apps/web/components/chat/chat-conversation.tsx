"use client";

import Link from "next/link";
import { Fragment, useEffect, useRef, useState } from "react";
import { ArrowUp, ImagePlus, Orbit, Square, X } from "lucide-react";

import { GoogleButton } from "@/components/account/google-button";
import { Conversation, ConversationContent, ConversationScrollButton } from "@/components/ai-elements/conversation";
import { Message, MessageContent, MessageResponse } from "@/components/ai-elements/message";
import { PromptInput, PromptInputActions, PromptInputSubmit, PromptInputTextarea } from "@/components/ai-elements/prompt-input";
import { AgentList } from "@/components/chat/agent-list";
import { AskCard } from "@/components/chat/ask-card";
import { ModelPicker } from "@/components/chat/model-picker";
import { SignInCard } from "@/components/chat/sign-in-card";
import { addPictureFiles } from "@/components/panel/add-pictures";
import { RightPanel } from "@/components/panel/right-panel";
import { UploadButton } from "@/components/panel/upload-button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SidebarMark } from "@/components/brand/sidebar-mark";
import { TaraLogo } from "@/components/brand/tara-logo";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useSidebar } from "@/components/ui/sidebar";
import { pictureSrc } from "@/lib/pictures";
import { isWide, usePanelStore } from "@/stores/panel-store";
import { isBusy, useWorkspaceStore } from "@/stores/workspace-store";

const toolName = (name: string) => name.replace("__", ".");

export function ConversationSkeleton() {
  return <div className="mx-auto mt-14 w-full max-w-3xl space-y-6 px-4 py-8 sm:px-8" aria-busy="true">
    <div className="ml-auto h-12 w-2/5 animate-pulse rounded-xl bg-muted" />
    <div className="h-24 w-4/5 animate-pulse rounded-xl bg-muted" />
  </div>;
}

/** One conversation. Without a `sessionId` it is the new-chat screen, and the first message makes the session. */
export function ChatConversation({ sessionId, initialPrompt = "" }: { sessionId?: string; initialPrompt?: string }) {
  const sidebar = useSidebar();
  const viewer = useWorkspaceStore((state) => state.viewer);
  const send = useWorkspaceStore((state) => state.send);
  const stop = useWorkspaceStore((state) => state.stop);
  const open = useWorkspaceStore((state) => state.open);
  const answer = useWorkspaceStore((state) => state.answer);
  const setStartedChat = useWorkspaceStore((state) => state.setStartedChat);
  const [createdId, setCreatedId] = useState<string>();
  const id = sessionId ?? createdId;
  const chat = useWorkspaceStore((state) => (id ? state.chats[id] : undefined));
  const live = useWorkspaceStore((state) => (id ? state.live[id] : undefined));
  const working = isBusy(chat);
  const signedIn = viewer.status === "user";
  const guest = viewer.status === "guest";
  useEffect(() => {
    if (id && signedIn) return open(id);
  }, [id, signedIn, open]);
  const [unsent, setUnsent] = useState<string>();
  const error = useWorkspaceStore((state) => (id ? state.errors[id] : undefined));
  const [input, setInput] = useState(initialPrompt);
  // On a full page load the prompt from the address arrives one render late.
  const [seenPrompt, setSeenPrompt] = useState(initialPrompt);
  if (initialPrompt !== seenPrompt) {
    setSeenPrompt(initialPrompt);
    if (initialPrompt && !input) setInput(initialPrompt);
  }
  const [loginOpen, setLoginOpen] = useState(false);
  // What a guest tried to send: it is shown with the way to sign in under it.
  const [held, setHeld] = useState<string | null>(null);
  const panelOpen = usePanelStore((state) => state.open);
  const initPanel = usePanelStore((state) => state.init);
  const setPanelOpen = usePanelStore((state) => state.setOpen);
  const unseen = usePanelStore((state) => state.unseen);
  const attached = usePanelStore((state) => state.attached);
  const detach = usePanelStore((state) => state.detach);
  const setAttached = usePanelStore((state) => state.setAttached);
  useEffect(() => initPanel(isWide()), [initPanel]);
  const [pictureProblem, setPictureProblem] = useState<string | null>(null);
  const addFiles = (files: File[]) => void addPictureFiles(files).then(setPictureProblem);
  const composer = useRef<HTMLTextAreaElement>(null);
  const centered = !id;

  // Grow the composer with its text, up to its max height, then scroll.
  useEffect(() => {
    const field = composer.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight}px`;
  }, [input, centered]);

  const submit = () => {
    const text = input.trim();
    if ((!text && !attached.length) || working || viewer.status === "loading") return;
    if (viewer.status !== "user") {
      if (guest) setHeld(text);
      else setLoginOpen(true);
      return;
    }
    setInput("");
    setUnsent(undefined);
    setPictureProblem(null);
    setAttached([]);
    const { id: used, sent } = send(id ?? null, text, attached);
    // Not sent: the words go back into the box, and a session that never started is left.
    void sent.then((problem) => {
      if (!problem) return;
      setInput((now) => now || text);
      if (!usePanelStore.getState().attached.length) setAttached(attached);
      setUnsent(problem);
      if (id) return;
      setCreatedId(undefined);
      setStartedChat(null);
      window.history.replaceState(window.history.state, "", "/chat");
    });
    if (!id) {
      setCreatedId(used);
      setStartedChat(used);
      // Next's patched pushState keeps the sidebar's active row in step without remounting this page.
      window.history.pushState(window.history.state, "", `/chat/${used}`);
    }
    composer.current?.focus({ preventScroll: true });
  };

  const header = <header className="flex h-14 shrink-0 items-center gap-2 px-3 sm:px-5">
    {guest ? <TaraLogo markClassName="size-6" /> : <Button type="button" variant="ghost" size="icon-sm" className="group/mark h-10 w-auto min-w-10 rounded-lg px-2 sm:h-8 sm:min-w-8" aria-label="Open sidebar" title="Open sidebar" onClick={sidebar.toggleSidebar}>
      <SidebarMark />
    </Button>}
    {guest ? null : chat ? <h1 className="truncate text-sm font-medium">{chat.title}</h1> : <h1 className="truncate text-sm font-medium text-muted-foreground">New chat</h1>}
    <Button type="button" variant="ghost" size="sm" className="relative ml-auto h-8 gap-1.5 rounded-lg px-2" aria-expanded={panelOpen} title="Orbit: your apps" onClick={() => setPanelOpen(!panelOpen, isWide())}>
      <Orbit aria-hidden="true" />Orbit
      {unseen && !panelOpen ? <span className="absolute top-1 right-1 size-1.5 rounded-full bg-accent" role="status" aria-label="Something new" /> : null}
    </Button>
    {guest ? <div className="flex shrink-0 items-center gap-2">
      <Button type="button" variant="outline" className="h-9 rounded-full px-4" onClick={() => setLoginOpen(true)}>Sign in</Button>
      <Button type="button" variant="accent" className="h-9 rounded-full px-4" onClick={() => setLoginOpen(true)}>Sign up</Button>
    </div> : null}
  </header>;

  const backdrop = sidebar.open ? <button type="button" aria-label="Close chat sidebar" className="fixed inset-0 z-[49] hidden cursor-default bg-foreground/15 backdrop-blur-[1px] md:block" onClick={() => sidebar.setOpen(false)} /> : null;

  const last = chat?.turns.at(-1);
  const notice = viewer.status === "error" ? viewer.message
    : unsent ?? error ?? (last?.status === "failed" ? last.error ?? "Tara could not answer. Try again." : undefined);
  const noticeBox = notice ? <p role="status" className="rounded-md border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground">{notice}</p> : null;
  // Signing in brings them back with what they had typed.
  const next = input.trim() ? `/chat?prompt=${encodeURIComponent(input.trim())}` : "/chat";
  const composerBox = <>
    <PromptInput className={`rounded-2xl border-border/70 bg-card/85 shadow-none backdrop-blur-xl transition-[border-color,box-shadow] duration-300 focus-within:border-accent/60 ${centered ? "p-2" : "p-2.5"}`} onSubmit={(event) => { event.preventDefault(); submit(); }}
      onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); }}
      onDrop={(event) => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        addFiles([...event.dataTransfer.files]);
      }}
    >
      {attached.length ? <ul className="flex flex-wrap gap-2 px-2 pt-1 pb-2" aria-label="Pictures to send">
        {attached.map((picture) => <li key={picture.id} className="relative">
          {/* eslint-disable-next-line @next/next/no-img-element -- a data URL held in the browser */}
          <img src={picture.url} alt={picture.name} className="size-16 rounded-lg border border-border object-cover" />
          <button type="button" aria-label={`Remove ${picture.name}`} onClick={() => detach(picture.id)} className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full border border-border bg-background text-foreground shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"><X className="size-3" aria-hidden="true" /></button>
        </li>)}
      </ul> : null}
      <PromptInputTextarea
        ref={composer}
        value={input}
        onChange={(event) => setInput(event.target.value)}
        onPaste={(event) => {
          if (!event.clipboardData.files.length) return;
          event.preventDefault();
          addFiles([...event.clipboardData.files]);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          // On phones and tablets Enter adds a new line; the send button submits.
          if (!window.matchMedia("(pointer: fine)").matches) return;
          event.preventDefault();
          submit();
        }}
        aria-label="Message"
        placeholder="What are you exploring?"
        enterKeyHint="enter"
        autoComplete="off"
        rows={1}
        className={centered
          ? "max-h-[40dvh] min-h-10 overflow-y-auto px-3 text-base leading-snug sm:max-h-64 sm:text-sm"
          : "max-h-[40dvh] min-h-12 overflow-y-auto px-3 text-base leading-relaxed sm:max-h-64 sm:text-sm"}
      />
      <PromptInputActions className="items-center justify-end px-1">
        <UploadButton onFiles={addFiles} variant="ghost" size="icon" className="mr-auto size-10 rounded-full" aria-label="Upload pictures" title="Upload pictures"><ImagePlus aria-hidden="true" /></UploadButton>
        <ModelPicker disabled={working} />
        {working && id
          ? <Button type="button" size="icon" variant="outline" className="size-10 rounded-full" aria-label="Stop response" onClick={() => void stop(id)}><Square /></Button>
          : <PromptInputSubmit size="icon" className="size-10 rounded-full p-0 [&_svg]:size-3.5" aria-label="Send message" title="Send message" disabled={(!input.trim() && !attached.length) || viewer.status === "loading"}><ArrowUp aria-hidden="true" strokeWidth={1.75} /></PromptInputSubmit>}
      </PromptInputActions>
    </PromptInput>
    {pictureProblem ? <p role="status" className="mt-2 text-center text-xs text-muted-foreground">{pictureProblem}</p> : null}
    <p className="mt-2 text-center text-xs leading-4 text-muted-foreground">{guest ? null : "Replies use your credit. Tara keeps working if you close the page. "}<Link href="/usage-policy" className="underline underline-offset-2 hover:text-foreground">Usage policy</Link></p>
  </>;

  const login = <Dialog open={loginOpen} onOpenChange={setLoginOpen}>
    <DialogContent>
      <DialogHeader><DialogTitle>Sign in to continue</DialogTitle></DialogHeader>
      <GoogleButton next={next} />
    </DialogContent>
  </Dialog>;

  let main;
  if (guest && held !== null) {
    main = <ScrollArea className="flex-1">
      <div className="mx-auto flex w-full max-w-3xl animate-in flex-col gap-4 px-4 py-6 duration-500 fade-in slide-in-from-bottom-3 sm:px-8">
        <Bubble role="user" text={held} images={attached.map((picture) => picture.url)} />
        <SignInCard next={next} />
      </div>
    </ScrollArea>;
  } else if (centered) {
    main = <div className="flex min-h-0 flex-1 items-center justify-center px-4 pb-14 sm:px-8">
      <div className="w-full max-w-3xl animate-in duration-700 fade-in slide-in-from-bottom-3">
        <h1 className="mb-6 text-center font-sans text-2xl leading-snug font-normal tracking-normal text-foreground sm:text-3xl">Where should we start?</h1>
        <div className="mb-3 empty:hidden">{noticeBox}</div>
        {composerBox}
      </div>
    </div>;
  } else if (!chat) {
    return <ConversationSkeleton />;
  } else {
    main = <>
        <Conversation className="min-h-0 flex-1">
          <ConversationContent className="mx-auto w-full max-w-3xl gap-6 px-4 py-6 sm:px-8">
            {chat?.messages.map((message, at) => {
              const turn = chat.turns.find((other) => other.id === message.turn);
              // A reply's subagents are listed once, where it first asked for them.
              const spawned = message.tools.includes("spawn_agent") && chat.messages.findIndex((other) => other.turn === message.turn && other.tools.includes("spawn_agent")) === at;
              const used = message.tools.filter((name) => name !== "spawn_agent" && name !== "ask_user" && !turn?.asks.some((ask) => ask.kind === "approval" && ask.tool === name));
              // What a reply asked sits after what it has said so far.
              const asks = chat.messages[at + 1]?.turn === message.turn ? [] : turn?.asks ?? [];
              return <Fragment key={message.id}>
                {message.text || message.images?.length ? <Bubble role={message.role} text={message.text} images={message.images} /> : null}
                {used.length ? <p className="text-xs text-muted-foreground">Used {used.map(toolName).join(", ")}</p> : null}
                {spawned && turn ? <AgentList agents={turn.agents} /> : null}
                {asks.map((ask) => <AskCard key={ask.call} ask={ask} onReply={(reply) => answer(chat.id, message.turn, ask.call, reply)} />)}
              </Fragment>;
            })}
            {live?.text ? <Bubble role="assistant" text={live.text} /> : null}
            {working && !live?.text ? <p role="status" className="text-sm text-muted-foreground">{live?.tool && live.tool !== "spawn_agent" ? `Using ${toolName(live.tool)}…` : "Tuning in…"}</p> : null}
            {noticeBox}
          </ConversationContent>
          <ConversationScrollButton />
        </Conversation>
        <div className="w-full shrink-0 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-8">
          <div className="mx-auto max-w-3xl">{composerBox}</div>
        </div>
    </>;
  }

  return <div className="relative flex min-h-0 flex-1 overflow-hidden">
    {backdrop}
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      {header}
      {main}
    </div>
    {panelOpen ? <RightPanel onText={(text) => setInput((now) => (now.trim() ? `${now}\n${text}` : text))} /> : null}
    {login}
  </div>;
}

function Bubble({ role, text, images }: { role: "user" | "assistant"; text: string; images?: string[] }) {
  const words = text ? <Message from={role} className={role === "assistant" ? "justify-start" : "justify-end"}>
    <MessageContent from={role} className={role === "user" ? "max-w-[85%] px-4 py-3" : "w-full max-w-full border-0 bg-transparent px-0 py-1 shadow-none ring-0"}>
      <MessageResponse>{text}</MessageResponse>
    </MessageContent>
  </Message> : null;
  if (!images?.length) return words;
  return <div className="flex flex-col items-end gap-2">
    <ul className="flex flex-wrap justify-end gap-2" aria-label="Pictures">
      {images.map((image, at) => <li key={at}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a private file, read with the sign-in cookie */}
        <img src={pictureSrc(image)} alt={`Picture ${at + 1}`} className="max-h-56 max-w-56 rounded-xl border border-border object-contain" />
      </li>)}
    </ul>
    {words}
  </div>;
}
