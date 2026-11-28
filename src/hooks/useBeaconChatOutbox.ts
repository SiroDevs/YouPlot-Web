"use client";

import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import type { BeaconChatMessage } from "@/domain/models/entities/Beacon";
import { deliverChatMessage } from "@/application/services/BeaconChatDelivery";
import { BeaconChatError } from "@/infrastructure/repos/BeaconChatRepo";

type PendingMessage = { id: string; body: string; senderName: string; createdAt: string; attempts: number };
type SendChatMessage = (slug: string, body: string, clientMessageId: string) => Promise<BeaconChatMessage>;

// Queues offline messages and retries transient sends when connectivity returns.
export function useBeaconChatOutbox(
  slug: string,
  send: SendChatMessage,
  mergeMessage: (message: BeaconChatMessage) => void,
  setMessages: Dispatch<SetStateAction<BeaconChatMessage[]>>,
  setError: Dispatch<SetStateAction<string | null>>,
) {
  const pendingRef = useRef(new Map<string, PendingMessage>());
  const sendingRef = useRef(new Set<string>());

  const deliver = useCallback(async (pending: PendingMessage): Promise<boolean> => {
    if (sendingRef.current.has(pending.id)) return true;
    sendingRef.current.add(pending.id);
    const pendingId = `pending-${pending.id}`;
    setDelivery(setMessages, pendingId, "sending");
    try {
      const result = await deliverChatMessage(
        () => send(slug, pending.body, pending.id), pending.attempts, isOnline,
        (error) => !(error instanceof BeaconChatError && error.status !== null && error.status < 500),
      );
      pending.attempts = result.attempts;
      if (result.state === "queued") {
        setDelivery(setMessages, pendingId, "queued");
        return true;
      }
      pendingRef.current.delete(pending.id);
      if (result.state === "sent") {
        setMessages((current) => current.filter((message) => message.id !== pendingId));
        mergeMessage(result.value);
        setError(null);
        return true;
      }
      setError(result.error instanceof BeaconChatError ? result.error.code : "chat_unavailable");
      setDelivery(setMessages, pendingId, "failed");
      return false;
    } finally {
      sendingRef.current.delete(pending.id);
    }
  }, [mergeMessage, send, setError, setMessages, slug]);

  const sendMessage = useCallback(async (body: string, senderName: string): Promise<boolean> => {
    const pending: PendingMessage = {
      id: crypto.randomUUID(), body, senderName, createdAt: new Date().toISOString(), attempts: 0,
    };
    pendingRef.current.set(pending.id, pending);
    mergeMessage({
      id: `pending-${pending.id}`, sender_kind: "viewer", sender_name: senderName,
      body, created_at: pending.createdAt, delivery: isOnline() ? "sending" : "queued",
    });
    return isOnline() ? deliver(pending) : true;
  }, [deliver, mergeMessage]);

  useEffect(() => {
    const flush = () => {
      if (!isOnline()) return;
      pendingRef.current.forEach((pending) => void deliver(pending));
    };
    window.addEventListener("online", flush);
    flush();
    return () => window.removeEventListener("online", flush);
  }, [deliver]);

  return sendMessage;
}

// Updates delivery feedback on the optimistic message row.
function setDelivery(
  setMessages: Dispatch<SetStateAction<BeaconChatMessage[]>>,
  id: string,
  delivery: "sending" | "queued" | "failed",
) {
  setMessages((current) => current.map((message) => message.id === id ? { ...message, delivery } : message));
}

function isOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine;
}
