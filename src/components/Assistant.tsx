"use client";

import { useEffect, useImperativeHandle, useMemo, useRef, useState, type FormEvent, type Ref } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, getToolName, isToolUIPart, type UIMessage } from "ai";
import { ArrowUp, Check, ChevronLeft, ChevronRight, FileText, Image as ImageIcon, LoaderCircle, Paperclip, RotateCcw, Route, Search, ShieldCheck, Sparkles, Square, SquarePen, Ticket as PassIcon, X } from "lucide-react";
import { proposalOutputSchema, type Operation, type ProposalOutput } from "@/lib/assistant-ops";
import { giveConsent, hasConsent } from "@/lib/assistant-consent";
import { isAttachmentPart, maxAttachmentImages, maxAttachmentsPerMessage, maxAttachmentText, type AttachmentInfo } from "@/lib/assistant-attachments";
import type { ImportImage } from "@/lib/documents";
import type { Journey } from "@/lib/journey";
import type { Forecast } from "@/lib/weather";
import { chosenTicketType, ticketAccept, ticketName, type TicketType } from "@/lib/tickets";
import { pkpassType } from "@/lib/pkpass";

export type AssistantView = { cityId: string; day: number; tripMode: boolean; today: boolean };
export type ApplyOutcome = { ok: true; token: string; stale: { id: string; city: string }[] } | { ok: false; error: string };
export type CardState = { status: "applying" } | { status: "applied"; token: string; stale: { id: string; city: string }[] } | { status: "undone" } | { status: "dismissed" } | { status: "failed"; error: string };
// A file attached in the chat, kept in the browser for a card that keeps it with a booking.
export type ChatFile = { id: string; name: string; file: File };
type Attaching = { id: string; name: string; mime: TicketType; file: File; ready: boolean; text?: string; images: ImportImage[]; unread?: number };
type Props = {
  // `thoroughModel` is a stronger, pricier model the traveller can switch to for the chat.
  journey: Journey; view: AssistantView; model: string; thoroughModel?: string;
  // The forecasts the page shows, by city, so the agent can answer about the weather.
  forecasts?: Record<string, Forecast>;
  onApply: (operations: Operation[], files: ChatFile[]) => ApplyOutcome | Promise<ApplyOutcome>;
  // Returns why the change can't be undone, or null once it is.
  onUndo: (token: string) => string | null | Promise<string | null>;
  onReplan: (cityId: string) => void;
  ref?: Ref<AssistantHandle>;
};
// Sends a message for the traveller, such as a planning failure: it opens the panel and sends once consent is given.
// `ask` sends at once; `prefill` opens with the text in the box, for the traveller to send or change.
export type AssistantHandle = { ask: (text: string) => void; prefill: (text: string) => void };

// The server's own reason, or what the hosting platform's plain-text errors and a lost connection mean.
export function errorText(error: Error) {
  try { const parsed = JSON.parse(error.message); if (typeof parsed?.error === "string") return parsed.error; } catch { /* not a JSON error body */ }
  if (/FUNCTION_INVOCATION_TIMEOUT|GATEWAY_TIMEOUT/.test(error.message)) return "The assistant took too long. Try again.";
  if (/FUNCTION_PAYLOAD_TOO_LARGE|Request Entity Too Large/i.test(error.message)) return "The chat is too long to send. Start a new chat.";
  if (error instanceof TypeError || /Failed to fetch|Load failed|NetworkError/.test(error.message)) return "Couldn't reach the assistant. Check your connection.";
  return "The assistant couldn't answer. Try again.";
}

// A chat that answers questions about the trip and suggests small changes as cards to apply. It hides behind a tab on
// the right edge; opening it adds an #assistant history entry so the back button or gesture closes it again.
export function Assistant({ journey, view, model, thoroughModel, forecasts, onApply, onUndo, onReplan, ref }: Props) {
  const [open, setOpen] = useState(false);
  // Quick each time the page loads, so the pricier model is only used when chosen.
  const [thorough, setThorough] = useState(false);
  const [consented, setConsented] = useState(false);
  const [input, setInput] = useState("");
  const [cards, setCards] = useState<Record<string, CardState>>({});
  const [attaching, setAttaching] = useState<Attaching[]>([]);
  const [attachError, setAttachError] = useState("");
  const files = useRef(new Map<string, ChatFile>());
  const nextFile = useRef(1);
  const picker = useRef<HTMLInputElement>(null);
  const pushed = useRef(false);
  const afterClose = useRef<(() => void) | null>(null);
  const drag = useRef<number | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  // A request waiting for consent before it is sent.
  const pending = useRef<string | null>(null);
  // Each request carries the recent conversation, the trip as it is now (see context()) and a fresh operation id for the
  // usage limit.
  // Page images of attached files go with the newest message only.
  const transport = useMemo(() => new DefaultChatTransport({ api: "/api/assistant", prepareSendMessagesRequest: ({ messages, body }) => ({
    body: { ...body, messages: messages.slice(-24).map((message, index, recent) => index === recent.length - 1 ? message : { ...message, parts: message.parts.filter((part) => part.type !== "file") }), operationId: crypto.randomUUID() },
  }) }), []);
  const { messages, sendMessage, status, error, stop, setMessages, regenerate, clearError } = useChat({ id: journey.id, transport });
  const busy = status === "submitted" || status === "streaming";

  // A reload on #assistant starts closed, without the entry.
  useEffect(() => { if (window.location.hash === "#assistant") window.history.replaceState(null, "", window.location.pathname + window.location.search); }, []);
  useEffect(() => {
    if (!open) return;
    const pop = () => {
      if (window.location.hash === "#assistant") return;
      pushed.current = false; setOpen(false);
      const next = afterClose.current; afterClose.current = null; next?.();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.querySelector("dialog[open]")) return;
      if (pushed.current) window.history.back(); else setOpen(false);
    };
    window.addEventListener("popstate", pop); window.addEventListener("keydown", escape);
    document.body.classList.add("assistant-open");
    return () => { window.removeEventListener("popstate", pop); window.removeEventListener("keydown", escape); document.body.classList.remove("assistant-open"); };
  }, [open]);
  useEffect(() => { log.current?.scrollTo?.({ top: log.current.scrollHeight }); }, [messages, status, open]);
  useEffect(() => {
    // Only where there is a keyboard already; on phones focusing would cover the chat with one.
    if (open && consented && window.matchMedia?.("(pointer: fine)").matches) field.current?.focus({ preventScroll: true });
  }, [open, consented]);

  // Only the trip's own cities' forecasts.
  const weather = () => Object.fromEntries(journey.cities.flatMap((city) => forecasts?.[city.id] ? [[city.id, forecasts[city.id]]] : []));
  const context = () => {
    const current = weather();
    return { body: { journey, view: { cityId: view.cityId, day: view.day, tripMode: view.tripMode }, consent: true, provider: { provider: "openrouter", model: thorough && thoroughModel ? thoroughModel : model }, ...(Object.keys(current).length ? { forecasts: current } : {}) } };
  };

  function show() {
    setConsented(hasConsent("assistant")); setOpen(true);
    if (window.location.hash !== "#assistant") { window.history.pushState(null, "", "#assistant"); pushed.current = true; }
  }
  function hide(then?: () => void) {
    if (pushed.current) { afterClose.current = then ?? null; window.history.back(); return; }
    setOpen(false); then?.();
  }
  function accept() {
    giveConsent("assistant");
    setConsented(true);
    const waiting = pending.current; pending.current = null;
    if (waiting) send(waiting);
  }
  // A pasted, dropped or chosen file is read here, for the agent to see its text and pages when the message is sent.
  function attach(list: File[]) {
    setAttachError("");
    const room = maxAttachmentsPerMessage - attaching.length;
    if (list.length > room) setAttachError(`Attach up to ${maxAttachmentsPerMessage} files at a time.`);
    for (const file of list.slice(0, Math.max(0, room))) {
      const mime = chosenTicketType(file);
      if (!mime) { setAttachError("Attach a PDF, JPEG, PNG or Wallet pass."); continue; }
      const id = `file${nextFile.current++}`;
      setAttaching((current) => [...current, { id, name: ticketName(file.name, mime), mime, file, ready: false, images: [] }]);
      // A Wallet pass is read as the text of its fields; a PDF or photo as its text and page images.
      const read = mime === pkpassType
        ? import("@/lib/pkpass").then(async ({ readPassFile }) => ({ text: await readPassFile(file, maxAttachmentText), images: [] as ImportImage[] }))
        : import("@/lib/documents").then(({ readDocument }) => readDocument(file));
      void read.then(({ text, images }) => {
        const pages = images.slice(0, maxAttachmentImages);
        setAttaching((current) => current.map((entry) => entry.id === id ? { ...entry, ready: true, images: pages, ...(text ? { text: text.slice(0, maxAttachmentText) } : {}), ...(images.length > pages.length ? { unread: images.length - pages.length } : {}) } : entry));
      }).catch((reason: unknown) => {
        setAttaching((current) => current.filter((entry) => entry.id !== id));
        setAttachError(reason instanceof Error ? reason.message : "Couldn't read that file.");
      });
    }
  }
  function send(text: string) {
    const message = text.trim();
    const ready = attaching.filter((entry) => entry.ready);
    if ((!message && !ready.length) || busy || ready.length < attaching.length) return;
    clearError(); setInput(""); setAttaching([]); setAttachError("");
    if (!ready.length) { void sendMessage({ text: message.slice(0, 2000) }, context()); return; }
    // The newest message carries at most a few page images in all; pages beyond them are noted as unread.
    let room = maxAttachmentImages;
    const parts: UIMessage["parts"] = message ? [{ type: "text", text: message.slice(0, 2000) }] : [];
    for (const entry of ready) {
      const images = entry.images.slice(0, room); room -= images.length;
      const unread = (entry.unread ?? 0) + entry.images.length - images.length;
      files.current.set(entry.id, { id: entry.id, name: entry.name, file: entry.file });
      const data: AttachmentInfo = { id: entry.id, name: entry.name, mime: entry.mime, ...(entry.text ? { text: entry.text } : {}), ...(unread ? { unread: Math.min(20, unread) } : {}) };
      parts.push({ type: "data-attachment", data }, ...images.map((image) => ({ type: "file" as const, mediaType: image.mediaType, url: `data:${image.mediaType};base64,${image.data}`, filename: `${entry.name} · ${image.label}` })));
    }
    void sendMessage({ role: "user", parts }, context());
  }
  useImperativeHandle(ref, () => ({
    ask(text: string) {
      show();
      if (hasConsent("assistant")) send(text); else pending.current = text;
    },
    prefill(text: string) {
      show(); setInput(text.slice(0, 2000));
    },
  }));
  function submit(event: FormEvent) { event.preventDefault(); send(input); }
  async function apply(id: string, proposal: ProposalOutput) {
    setCards((current) => ({ ...current, [id]: { status: "applying" } }));
    const outcome = await onApply(proposal.operations, [...files.current.values()]);
    setCards((current) => ({ ...current, [id]: outcome.ok ? { status: "applied", token: outcome.token, stale: outcome.stale } : { status: "failed", error: outcome.error } }));
  }
  async function undo(id: string, token: string) {
    setCards((current) => ({ ...current, [id]: { status: "applying" } }));
    const problem = await onUndo(token);
    setCards((current) => ({ ...current, [id]: problem ? { status: "failed", error: problem } : { status: "undone" } }));
  }

  const suggestions = view.tripMode || view.today
    ? ["What's next?", "I'm running 30 minutes late", "I've finished my current visit"]
    : ["What could I still fit in?", `Make Day ${view.day + 1} lighter`, "Start each day 30 minutes earlier"];
  const waiting = status === "submitted" || (status === "streaming" && !messages.at(-1)?.parts.some((part) => part.type === "text" && part.text));
  // A reply can end with nothing to show, for example when the model kept proposing changes that failed their checks.
  const last = messages.at(-1);
  const silent = status === "ready" && last?.role === "assistant" && !last.parts.some((part) => (part.type === "text" && part.text.trim())
    || (isToolUIPart(part) && getToolName(part) === "propose_changes" && part.state === "output-available" && proposalOutputSchema.safeParse(part.output).data?.ok));

  return <>
    {!open && <button type="button" className="assistant-tab" aria-label="Open trip assistant" title="Trip assistant"
      onClick={show}
      onPointerDown={(event) => { drag.current = event.clientX; event.currentTarget.setPointerCapture?.(event.pointerId); }}
      onPointerMove={(event) => { if (drag.current !== null && drag.current - event.clientX > 24) { drag.current = null; show(); } }}
      onPointerUp={() => { drag.current = null; }}
    ><ChevronLeft size={14} /><Sparkles size={17} /></button>}
    <aside className={`assistant-panel ${open ? "open" : ""}`} aria-label="Trip assistant" aria-hidden={!open} inert={!open}>
      <header className="assistant-header">
        <span className="assistant-mark"><Sparkles size={16} /></span>
        <strong>Trip assistant</strong>
        {thoroughModel && consented && <select className="assistant-mode" aria-label="Assistant mode" value={thorough ? "thorough" : "quick"} onChange={(event) => setThorough(event.target.value === "thorough")}>
          <option value="quick">Quick</option>
          <option value="thorough">Thorough</option>
        </select>}
        {messages.length > 0 && <button type="button" className="icon-button" title="New chat" aria-label="New chat" disabled={busy} onClick={() => { setMessages([]); setCards({}); files.current.clear(); clearError(); }}><SquarePen size={17} /></button>}
        <button type="button" className="icon-button" title="Close" aria-label="Close trip assistant" onClick={() => hide()}><ChevronRight size={19} /></button>
      </header>
      {!consented ? <div className="assistant-consent">
        <ShieldCheck size={26} />
        <h3>Before you chat</h3>
        <p>Your messages, files and trip details are shared with an AI service to answer. Short notes from your chats are kept so the assistant remembers them. Charges apply based on AI and map usage.</p>
        <p>Nothing changes until you tap Apply.</p>
        <button type="button" className="button primary" onClick={accept}><Check size={16} />I agree, start chatting</button>
      </div> : <>
        <div className="assistant-log" ref={log} aria-live="polite">
          {!messages.length && <div className="assistant-empty">
            <p>Ask about your plan or tell me what to change. I&apos;ll suggest it as a card for you to apply.</p>
            <div className="assistant-chips">{suggestions.map((text) => <button type="button" key={text} onClick={() => send(text)}>{text}</button>)}</div>
          </div>}
          <AssistantMessages messages={messages} cards={cards} onApply={(id, proposal) => void apply(id, proposal)} onDismiss={(id) => setCards((current) => ({ ...current, [id]: { status: "dismissed" } }))} onUndo={(id, token) => void undo(id, token)} onReplan={(cityId) => hide(() => onReplan(cityId))} />
          {silent && <p className="assistant-note">I couldn&apos;t work that one out. Try saying it another way, or make the change in the editor.</p>}
          {waiting && <p className="assistant-thinking"><LoaderCircle size={14} className="spin" />Thinking…</p>}
          {error && <div className="assistant-error" role="alert"><span>{errorText(error)}</span><button type="button" className="button secondary small" onClick={() => { clearError(); void regenerate(context()); }}>Try again</button></div>}
        </div>
        <form className="assistant-input" onSubmit={submit}
          onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); }}
          onDrop={(event) => { if (!event.dataTransfer.files.length) return; event.preventDefault(); attach([...event.dataTransfer.files]); }}>
          {(attaching.length > 0 || attachError) && <div className="assistant-attachments">
            {attaching.map((entry) => <span key={entry.id} className="assistant-file">
              {entry.ready ? <FileIcon mime={entry.mime} /> : <LoaderCircle size={13} className="spin" />}<span>{entry.name}</span>
              <button type="button" className="icon-button" aria-label={`Remove ${entry.name}`} title="Remove" onClick={() => setAttaching((current) => current.filter((other) => other.id !== entry.id))}><X size={12} /></button>
            </span>)}
            {attachError && <p className="assistant-attach-error" role="alert">{attachError}</p>}
          </div>}
          <button type="button" className="icon-button assistant-attach" aria-label="Attach a ticket or booking" title="Attach a ticket or booking" disabled={attaching.length >= maxAttachmentsPerMessage} onClick={() => picker.current?.click()}><Paperclip size={17} /></button>
          <input ref={picker} type="file" hidden multiple accept={ticketAccept} aria-label="Attach a file" onChange={(event) => { const chosen = [...(event.target.files ?? [])]; event.target.value = ""; attach(chosen); }} />
          <textarea ref={field} rows={1} value={input} maxLength={2000} placeholder="Ask or tell me what to change…" aria-label="Message the trip assistant"
            onChange={(event) => setInput(event.target.value)}
            onPaste={(event) => { const pasted = [...event.clipboardData.files]; if (!pasted.length) return; event.preventDefault(); attach(pasted); }}
            onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(input); } }} />
          {busy ? <button type="button" className="round-send" aria-label="Stop" title="Stop" onClick={() => void stop()}><Square size={14} /></button>
            : <button type="submit" className="round-send" aria-label="Send" title="Send" disabled={(!input.trim() && !attaching.length) || attaching.some((entry) => !entry.ready)}><ArrowUp size={17} /></button>}
        </form>
      </>}
    </aside>
  </>;
}

function FileIcon({ mime }: { mime: TicketType }) {
  return mime === pkpassType ? <PassIcon size={13} /> : mime === "application/pdf" ? <FileText size={13} /> : <ImageIcon size={13} />;
}

type MessagesProps = {
  messages: UIMessage[]; cards: Record<string, CardState>;
  onApply: (id: string, proposal: ProposalOutput) => void; onDismiss: (id: string) => void; onUndo: (id: string, token: string) => void; onReplan: (cityId: string) => void;
};

// Replies are plain text. Proposals become cards; a proposal that failed its checks is left out, since the assistant
// explains it in words. Place lookups show as a quiet line.
export function AssistantMessages({ messages, cards, onApply, onDismiss, onUndo, onReplan }: MessagesProps) {
  return <>{messages.map((message) => <div key={message.id} className={`assistant-message ${message.role}`}>
    {message.parts.map((part, index) => {
      if (part.type === "text") return part.text.trim() ? <p key={index} className="assistant-text">{part.text}</p> : null;
      if (isAttachmentPart(part)) return <span key={index} className="assistant-file"><FileIcon mime={part.data.mime} /><span>{part.data.name}</span></span>;
      if (!isToolUIPart(part)) return null;
      const name = getToolName(part);
      if (name === "find_place") {
        const query = typeof (part.input as { query?: unknown } | undefined)?.query === "string" ? (part.input as { query: string }).query : "a place";
        return <p key={index} className="assistant-note"><Search size={13} />{part.state === "output-available" ? "Looked up" : "Looking up"} “{query}” on Google</p>;
      }
      if (name !== "propose_changes") return null;
      if (part.state !== "output-available") return part.state === "input-streaming" || part.state === "input-available" ? <p key={index} className="assistant-note"><LoaderCircle size={13} className="spin" />Preparing a suggestion…</p> : null;
      const proposal = proposalOutputSchema.safeParse(part.output);
      if (!proposal.success || !proposal.data.ok) return null;
      const id = part.toolCallId;
      return <ProposalCard key={index} proposal={proposal.data} state={cards[id]} onApply={() => onApply(id, proposal.data)} onDismiss={() => onDismiss(id)} onUndo={(token) => onUndo(id, token)} onReplan={onReplan} />;
    })}
  </div>)}</>;
}

export function ProposalCard({ proposal, state, onApply, onDismiss, onUndo, onReplan }: { proposal: ProposalOutput; state?: CardState; onApply: () => void; onDismiss: () => void; onUndo: (token: string) => void; onReplan: (cityId: string) => void }) {
  if (state?.status === "dismissed") return <p className="assistant-note">Dismissed: {proposal.summary}</p>;
  return <section className={`proposal-card ${state?.status ?? "pending"}`} aria-label={`Suggestion: ${proposal.summary}`}>
    <h3>{proposal.summary}</h3>
    <ul className="proposal-changes">{proposal.changes.map((line, index) => <li key={index}>{line}</li>)}</ul>
    {proposal.warnings.length > 0 && <ul className="proposal-warnings">{proposal.warnings.map((line, index) => <li key={index}>{line}</li>)}</ul>}
    {state?.status === "failed" && <p className="proposal-error" role="alert">{state.error}</p>}
    <div className="proposal-actions">
      {!state && <><button type="button" className="button primary small" onClick={onApply}><Check size={15} />Apply</button><button type="button" className="button secondary small" onClick={onDismiss}>Dismiss</button></>}
      {state?.status === "applying" && <span className="proposal-status"><LoaderCircle size={14} className="spin" /></span>}
      {state?.status === "applied" && <>
        <span className="proposal-status"><Check size={14} />Applied</span>
        <button type="button" className="button secondary small" onClick={() => onUndo(state.token)}><RotateCcw size={14} />Undo</button>
        {state.stale.map((city) => <button type="button" key={city.id} className="button secondary small" onClick={() => onReplan(city.id)}><Route size={14} />Replan {city.city}</button>)}
      </>}
      {state?.status === "undone" && <span className="proposal-status">Undone</span>}
    </div>
  </section>;
}
