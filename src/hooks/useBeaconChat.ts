"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import type { BeaconChatMessage } from "@/domain/models/entities/Beacon";
import { parseRealtimeBeaconChatEvent } from "@/application/dtos/BeaconChatDto";
import { BeaconChatError, BeaconChatRepo } from "@/infrastructure/repos/BeaconChatRepo";
import { createSupabaseBrowserClient, ensureAnonymousViewer } from "@/infrastructure/supabase/browser";

// Loads, sends, and moderates text chat for one beacon link.
export function useBeaconChat(slug: string, status: string) {
  const [messages, setMessages] = useState<BeaconChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reported, setReported] = useState<Set<string>>(() => new Set());
  const repositoryRef = useRef<BeaconChatRepo | null>(null);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const mergeMessages = useCallback((incoming: BeaconChatMessage[]) => {
    setMessages((current) => {
      const merged = new Map(current.map((message) => [message.id, message]));
      incoming.forEach((message) => {
        if (message.client_message_id) {
          for (const [id, currentMessage] of merged) {
            if (currentMessage.delivery && currentMessage.client_message_id === message.client_message_id) merged.delete(id);
          }
        }
        merged.set(message.id, message);
      });
      return [...merged.values()].sort((left, right) => left.created_at.localeCompare(right.created_at));
    });
  }, []);

  const mergeMessage = useCallback((incoming: BeaconChatMessage) => mergeMessages([incoming]), [mergeMessages]);

  useEffect(() => {
    const client = createSupabaseBrowserClient();
    const repository = new BeaconChatRepo(client);
    repositoryRef.current = repository;
    let cancelled = false;
    let channel: RealtimeChannel | undefined;
    let isConnected = false;
    const refreshTimer = status === "ended" ? undefined : setInterval(() => {
      if (!isConnected) void loadLatest();
    }, 15_000);

    async function loadLatest() {
      try {
        const latest = await repository.getMessages(slug);
        if (cancelled) return;
        mergeMessages(latest);
        setHasMore(latest.length === 50);
        setError(null);
      } catch {
        if (!cancelled) setError("chat_unavailable");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    async function connect() {
      if (status === "ended") return;
      try {
        await ensureAnonymousViewer(client);
        if (cancelled) return;
        channel = client.channel(`beacon:${slug}`, { config: { private: true } })
          .on("broadcast", { event: "chat" }, ({ payload }) => {
            const event = parseRealtimeBeaconChatEvent(payload);
            if (!event) return;
            if (event.kind === "deleted") {
              setMessages((current) => current.filter((message) => message.id !== event.id));
            } else {
              mergeMessage(event.message);
            }
          }).subscribe((channelStatus) => {
            if (cancelled) return;
            isConnected = channelStatus === "SUBSCRIBED";
            setConnected(isConnected);
            if (isConnected) void loadLatest();
          });
      } catch {
        if (!cancelled) setConnected(false);
      }
    }

    void loadLatest();
    void connect();
    return () => {
      cancelled = true;
      if (refreshTimer) clearInterval(refreshTimer);
      if (channel) void client.removeChannel(channel);
      repositoryRef.current = null;
    };
  }, [mergeMessage, mergeMessages, slug, status]);

  const loadOlder = useCallback(async () => {
    const repository = repositoryRef.current;
    const firstMessage = messagesRef.current.find((message) => !message.delivery);
    if (!repository || !firstMessage || !hasMore || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const older = await repository.getMessages(slug, firstMessage.created_at);
      mergeMessages(older);
      setHasMore(older.length === 50);
    } catch {
      setError("chat_unavailable");
    } finally {
      setLoadingOlder(false);
    }
  }, [hasMore, loadingOlder, mergeMessages, slug]);

  const sendMessage = useCallback(async (senderName: string, body: string) => {
    const repository = repositoryRef.current;
    if (!repository) return false;
    const clientMessageId = crypto.randomUUID();
    const temporaryId = `pending-${clientMessageId}`;
    mergeMessage({
      id: temporaryId, client_message_id: clientMessageId, sender_kind: "viewer",
      sender_name: senderName, body, created_at: new Date().toISOString(), delivery: "sending"
    });
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const message = await repository.sendMessage({ slug, clientMessageId, senderName, body });
        mergeMessage({ ...message, client_message_id: clientMessageId });
        setError(null);
        return true;
      } catch (cause) {
        const failure = cause instanceof BeaconChatError ? cause : new BeaconChatError("chat_unavailable", null);
        if (failure.status !== null && (failure.status < 500 || failure.status === 429)) {
          setError(failure.code);
          break;
        }
        setError(failure.code);
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
      }
    }
    setMessages((current) => current.map((message) => message.id === temporaryId
      ? { ...message, delivery: "failed" } : message));
    return false;
  }, [mergeMessage, slug]);

  const reportMessage = useCallback(async (messageId: string) => {
    const repository = repositoryRef.current;
    if (!repository) return false;
    try {
      await repository.reportMessage(slug, messageId);
      setReported((current) => new Set(current).add(messageId));
      setError(null);
      return true;
    } catch (cause) {
      setError(cause instanceof BeaconChatError ? cause.code : "report_unavailable");
      return false;
    }
  }, [slug]);

  return { messages, loading, loadingOlder, hasMore, connected, error, reported, loadOlder, sendMessage, reportMessage };
}
