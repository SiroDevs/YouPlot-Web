"use client";

import { useEffect, useRef, useState } from "react";
import type { BeaconSnapshot } from "@/domain/models/entities/Beacon";
import { messages } from "@/lib/i18n/messages";
import { useBeaconChat } from "@/hooks/useBeaconChat";
import { useBeaconAccount } from "@/hooks/useBeaconAccount";
import { BeaconAccountPanel } from "@/components/account/BeaconAccountPanel";

const copy = messages.en.viewer;

// Shows account-based plain-text chat and read-only lifecycle states.
export function BeaconChatPanel({ snapshot }: Readonly<{ snapshot: BeaconSnapshot }>) {
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [unread, setUnread] = useState(0);
  const initializedRef = useRef(false);
  const seenIdsRef = useRef(new Set<string>());
  const endRef = useRef<HTMLDivElement>(null);
  const chat = useBeaconChat(snapshot.beacon.slug, snapshot.beacon.status);
  const account = useBeaconAccount();
  const isOwner = snapshot.beacon.is_owner;
  const canSend = snapshot.beacon.status === "live" && account.isAccountSignedIn && account.isNameSet &&
    (snapshot.beacon.chat_mode === "members" || snapshot.beacon.is_owner);

  useEffect(() => {
    if (chat.loading) return;
    if (!initializedRef.current) {
      chat.messages.forEach((message) => seenIdsRef.current.add(message.id));
      initializedRef.current = true;
      return;
    }
    const unseen = chat.messages.filter((message) => !seenIdsRef.current.has(message.id));
    unseen.forEach((message) => seenIdsRef.current.add(message.id));
    if (!open && unseen.length > 0) setUnread((count) => count + unseen.length);
  }, [chat.loading, chat.messages, open]);

  useEffect(() => {
    if (open) {
      setUnread(0);
      endRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [open, chat.messages.length]);

  async function submitMessage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanBody = body.trim();
    if (!cleanBody || !canSend || sending) return;
    setSending(true);
    const sent = await chat.sendMessage(cleanBody, account.profile?.name ?? copy.chatYou);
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
          <span className="beacon-skeleton beacon-chat-skeleton-name" /><span className="beacon-skeleton beacon-chat-skeleton-line" />
        </li>)}
        {!chat.loading && chat.messages.length === 0 && <li className="beacon-chat-empty">{copy.chatNoMessages}</li>}
        {chat.messages.map((message) => <li key={message.id} className="beacon-chat-message">
          <div className="beacon-chat-message-heading"><strong>{message.sender_name}</strong>
            {message.sender_kind === "owner" && <span>{copy.broadcasterBadge}</span>}
            <time dateTime={message.created_at}>{formatMessageTime(message.created_at)}</time>
          </div>
          <p>{message.body}</p>
          {message.delivery === "failed" && <p className="beacon-chat-failed">{copy.chatNotSent}</p>}
          {message.delivery === "queued" && <p className="beacon-chat-queued">{copy.chatQueued}</p>}
          {message.delivery === "sending" && <p className="beacon-chat-delivery">{copy.chatSending}</p>}
          {isOwner && !message.delivery && <div className="beacon-chat-moderation">
            {message.sender_kind === "viewer" && <button type="button" disabled={chat.moderating.has(message.id)}
              onClick={() => void chat.muteMessage(message.id)}>{copy.chatMuteMember}</button>}
            <button type="button" disabled={chat.moderating.has(message.id)}
              onClick={() => void chat.deleteMessage(message.id)}>{copy.chatDeleteMessage}</button>
          </div>}
          {!message.delivery && <button className="beacon-chat-report" type="button"
            disabled={chat.reported.has(message.id)} onClick={() => void chat.reportMessage(message.id)}>
            {chat.reported.has(message.id) ? copy.chatReported : copy.chatReport}
          </button>}
        </li>)}
      </ol>
      <div ref={endRef} />
      {errorMessage && <p className="beacon-chat-error" role="status">{errorMessage}</p>}
      {chat.moderationNotice === "message_deleted" && <p role="status">{copy.chatMessageDeleted}</p>}
      {chat.moderationNotice === "member_muted" && <p role="status">{copy.chatMemberMuted}</p>}
      {snapshot.beacon.chat_mode === "owner_only" && !snapshot.beacon.is_owner && <p className="beacon-chat-note">{copy.ownerOnly}</p>}
      {snapshot.beacon.status === "paused" && <p className="beacon-chat-note">{copy.chatPaused}</p>}
      {snapshot.beacon.status === "ended" && <p className="beacon-chat-note">{copy.chatEnded}</p>}
      {snapshot.beacon.status === "live" && <BeaconAccountPanel purpose="chat" />}
      {canSend && <form className="beacon-chat-form" onSubmit={submitMessage}>
        <label>{copy.chatMessage}<textarea value={body} maxLength={500} rows={3}
          onChange={(event) => setBody(event.target.value)} /></label>
        <button type="submit" disabled={sending || !body.trim()}>{sending ? copy.chatSending : copy.chatSend}</button>
      </form>}
    </div>}
  </section>;
}

function getChatError(copyText: typeof copy, error: string | null): string | null {
  if (error === "rate_limited") return copyText.chatRateLimited;
  if (error === "chat_closed") return copyText.chatClosed;
  if (error === "muted") return copyText.chatMuted;
  if (error === "account_required" || error === "name_required") return copyText.chatAccountRequired;
  if (error === "report_unavailable") return copyText.chatReportUnavailable;
  if (error === "moderation_unavailable") return copyText.chatModerationUnavailable;
  return error ? copyText.chatUnavailable : null;
}

// Formats a chat timestamp for the viewer locale.
function formatMessageTime(value: string): string {
  return new Intl.DateTimeFormat(messages.en.locale, { hour: "numeric", minute: "2-digit" }).format(new Date(value));
}
