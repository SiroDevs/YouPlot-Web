"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import type { BeaconChatMessage } from "@/domain/models/entities/Beacon";
import { parseRealtimeBeaconChatDeletion, parseRealtimeBeaconChatMessage } from "@/application/dtos/BeaconChatDto";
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
  const [moderating, setModerating] = useState<Set<string>>(() => new Set());
  const [moderationNotice, setModerationNotice] = useState<string | null>(null);
  const repositoryRef = useRef<BeaconChatRepo | null>(null);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const mergeMessages = useCallback((incoming: BeaconChatMessage[]) => {
    setMessages((current) => {
      const merged = new Map(current.map((message) => [message.id, message]));
      incoming.forEach((message) => merged.set(message.id, message));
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
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let isConnected = false;
    let connecting = false;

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
      if (cancelled || status === "ended" || connecting) return;
      connecting = true;
      if (channel) await client.removeChannel(channel);
      channel = undefined;
      try {
        await ensureAnonymousViewer(client);
        await client.realtime.setAuth();
        if (cancelled) return;
        channel = client.channel(`beacon:${slug}`, { config: { private: true } })
          .on("broadcast", { event: "chat" }, ({ payload }) => {
            const message = parseRealtimeBeaconChatMessage(payload);
            if (message) mergeMessage(message);
          }).on("broadcast", { event: "chat_deleted" }, ({ payload }) => {
            const id = parseRealtimeBeaconChatDeletion(payload);
            if (id) setMessages((current) => current.filter((message) => message.id !== id));
          }).subscribe((channelStatus) => {
            if (cancelled) return;
            isConnected = channelStatus === "SUBSCRIBED";
            setConnected(isConnected);
            if (isConnected) void loadLatest();
          });
      } catch {
        if (!cancelled) setConnected(false);
      } finally {
        connecting = false;
      }
    }

    const auth = client.auth.onAuthStateChange((event) => {
      if (event === "INITIAL_SESSION") return;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => void connect(), 100);
    });
    const refreshTimer = status === "ended" ? undefined : setInterval(() => {
      if (!isConnected) void loadLatest();
    }, 15_000);

    void loadLatest();
    void connect();
    return () => {
      cancelled = true;
      if (refreshTimer) clearInterval(refreshTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      auth.data.subscription.unsubscribe();
      if (channel) void client.removeChannel(channel);
      repositoryRef.current = null;
    };
  }, [mergeMessage, mergeMessages, slug, status]);

  const loadOlder = useCallback(async () => {
    const repository = repositoryRef.current;
    const firstMessage = messagesRef.current[0];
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

  const sendMessage = useCallback(async (body: string, senderName: string) => {
    const repository = repositoryRef.current;
    if (!repository) return false;
    const temporaryId = `pending-${crypto.randomUUID()}`;
    mergeMessage({ id: temporaryId, sender_kind: "viewer", sender_name: senderName, body,
      created_at: new Date().toISOString(), delivery: "sending" });
    try {
      const message = await repository.sendMessage(slug, body);
      setMessages((current) => current.filter((item) => item.id !== temporaryId));
      mergeMessage(message);
      setError(null);
      return true;
    } catch (cause) {
      const failure = cause instanceof BeaconChatError ? cause : new BeaconChatError("chat_unavailable", null);
      setError(failure.code);
      setMessages((current) => current.map((item) => item.id === temporaryId
        ? { ...item, delivery: "failed" } : item));
      return false;
    }
  }, [mergeMessage, slug]);

  const moderateMessage = useCallback(async (messageId: string, action: "delete" | "mute") => {
    const repository = repositoryRef.current;
    if (!repository) return false;
    setModerating((current) => new Set(current).add(messageId));
    setModerationNotice(null);
    try {
      if (action === "delete") {
        await repository.deleteMessage(messageId);
        setMessages((current) => current.filter((message) => message.id !== messageId));
      } else {
        await repository.muteMessage(messageId);
      }
      setError(null);
      setModerationNotice(action === "delete" ? "message_deleted" : "member_muted");
      return true;
    } catch {
      setError("moderation_unavailable");
      return false;
    } finally {
      setModerating((current) => {
        const next = new Set(current);
        next.delete(messageId);
        return next;
      });
    }
  }, []);

  const reportMessage = useCallback(async (messageId: string) => {
    const repository = repositoryRef.current;
    if (!repository) return false;
    try {
      await repository.reportMessage(messageId);
      setReported((current) => new Set(current).add(messageId));
      setError(null);
      return true;
    } catch (cause) {
      setError(cause instanceof BeaconChatError ? cause.code : "report_unavailable");
      return false;
    }
  }, []);

  return {
    messages, loading, loadingOlder, hasMore, connected, error, reported, moderating, moderationNotice,
    loadOlder, sendMessage, reportMessage,
    deleteMessage: (id: string) => moderateMessage(id, "delete"),
    muteMessage: (id: string) => moderateMessage(id, "mute"),
  };
}
