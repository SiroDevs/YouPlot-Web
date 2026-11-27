"use client";

import { useEffect, useRef, useState } from "react";
import type { BeaconSnapshot } from "@/domain/models/entities/Beacon";
import { messages } from "@/lib/i18n/messages";
import { useBeaconChat } from "@/hooks/useBeaconChat";

const copy = messages.en.viewer;
const displayNameKey = "youplot.beacon.chat-name";

// Shows plain-text chat with reporting, history, and broadcaster read-only states.
export function BeaconChatPanel({ snapshot }: Readonly<{ snapshot: BeaconSnapshot }>) {
  const [open, setOpen] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [unread, setUnread] = useState(0);
  const initializedRef = useRef(false);
  const seenIdsRef = useRef(new Set<string>());
  const endRef = useRef<HTMLDivElement>(null);
  const chat = useBeaconChat(snapshot.beacon.slug, snapshot.beacon.status);
  const canSend = snapshot.beacon.status === "live" && snapshot.beacon.chat_mode === "viewers";

  useEffect(() => {
    try {
      setDisplayName(localStorage.getItem(displayNameKey) ?? copy.defaultDisplayName);
    } catch {
      setDisplayName(copy.defaultDisplayName);
    }
  }, []);

  useEffect(() => {
    if (chat.loading) return;
    if (!initializedRef.current) {
      chat.messages.forEach((message) => seenIdsRef.current.add(message.id));
      initializedRef.current = true;
      return;
    }
    const unseenMessages = chat.messages.filter((message) => !seenIdsRef.current.has(message.id));
    unseenMessages.forEach((message) => seenIdsRef.current.add(message.id));
    if (!open && unseenMessages.length > 0) setUnread((count) => count + unseenMessages.length);
  }, [chat.loading, chat.messages, open]);

  useEffect(() => {
    if (open) {
      setUnread(0);
      endRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [open, chat.messages.length]);

  // Sends a trimmed message and remembers the viewer's display name locally.
  async function submitMessage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanBody = body.trim();
    const cleanName = displayName.trim().slice(0, 32);
    if (!cleanBody || !cleanName || !canSend || sending) return;
    try {
      localStorage.setItem(displayNameKey, cleanName);
    } catch {
      // Keep the entered name for this page when browser storage is unavailable.
    }
    setSending(true);
    const sent = await chat.sendMessage(cleanName, cleanBody);
    if (sent) setBody("");
    setSending(false);
  }

  const errorMessage = getChatError(copy, chat.error);

  return <section className="beacon-chat" aria-labelledby="beacon-chat-title">
    <div className="beacon-chat-heading">
      <h2 id="beacon-chat-title">{copy.chatTitle}</h2>
      <button type="button" aria-expanded={open} onClick={() => setOpen((current) => !current)}>
        {open ? copy.chatClose : copy.chatOpen}
        {!open && unread > 0 && <span className="beacon-chat-unread">{unread}</span>}
      </button>
    </div>
    {open && <div className="beacon-chat-content">
      {chat.hasMore && <button className="beacon-chat-older" type="button" disabled={chat.loadingOlder} onClick={() => void chat.loadOlder()}>
        {chat.loadingOlder ? copy.chatLoading : copy.chatOlder}
      </button>}
      <ol className="beacon-chat-messages" aria-live="polite" aria-relevant="additions text">
        {chat.loading && Array.from({ length: 3 }, (_, index) => <li key={`skeleton-${index}`} className="beacon-chat-skeleton-row" aria-hidden="true">
          <span className="beacon-skeleton beacon-chat-skeleton-name" />
          <span className="beacon-skeleton beacon-chat-skeleton-line" />
        </li>)}
        {!chat.loading && chat.messages.length === 0 && <li className="beacon-chat-empty">{copy.chatNoMessages}</li>}
        {chat.messages.map((message) => <li key={message.id} className="beacon-chat-message">
          <div className="beacon-chat-message-heading">
            <strong>{message.sender_name}</strong>
            {message.sender_kind === "owner" && <span>{copy.broadcasterBadge}</span>}
            <time dateTime={message.created_at}>{formatMessageTime(message.created_at)}</time>
          </div>
          <p>{message.body}</p>
          {message.delivery === "failed" && <p className="beacon-chat-failed">{copy.chatNotSent}</p>}
          {message.delivery !== "sending" && <button
            className="beacon-chat-report" type="button" disabled={chat.reported.has(message.id)}
            onClick={() => void chat.reportMessage(message.id)}>
            {chat.reported.has(message.id) ? copy.chatReported : copy.chatReport}
          </button>}
        </li>)}
      </ol>
      <div ref={endRef} />
      {errorMessage && <p className="beacon-chat-error" role="status">{errorMessage}</p>}
      {snapshot.beacon.chat_mode === "owner_only" && <p className="beacon-chat-note">{copy.ownerOnly}</p>}
      {snapshot.beacon.status === "paused" && <p className="beacon-chat-note">{copy.chatPaused}</p>}
      {snapshot.beacon.status === "ended" && <p className="beacon-chat-note">{copy.chatEnded}</p>}
      <form className="beacon-chat-form" onSubmit={submitMessage}>
        <label>{copy.chatName}<input value={displayName} maxLength={32} onChange={(event) => setDisplayName(event.target.value)} disabled={!canSend} /></label>
        <label>{copy.chatMessage}<textarea value={body} maxLength={500} rows={3} onChange={(event) => setBody(event.target.value)} disabled={!canSend} /></label>
        <button type="submit" disabled={!canSend || sending || !body.trim() || !displayName.trim()}>
          {sending ? copy.chatSending : copy.chatSend}
        </button>
      </form>
    </div>}
  </section>;
}

function getChatError(copyText: typeof copy, error: string | null): string | null {
  if (error === "rate_limited") return copyText.chatRateLimited;
  if (error === "chat_paused") return copyText.chatPaused;
  if (error === "chat_closed") return copyText.chatClosed;
  if (error === "owner_only") return copyText.ownerOnly;
  if (error === "viewer_muted") return copyText.chatMuted;
  if (error === "viewer_globally_blocked") return copyText.chatGloballyBlocked;
  if (error === "report_unavailable") return copyText.chatReportUnavailable;
  return error ? copyText.chatUnavailable : null;
}

// Formats a chat timestamp for the viewer locale.
function formatMessageTime(value: string): string {
  return new Intl.DateTimeFormat(messages.en.locale, { hour: "numeric", minute: "2-digit" }).format(new Date(value));
}
