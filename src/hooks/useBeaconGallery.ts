"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import type { BeaconMedia } from "@/domain/models/entities/Beacon";
import { BeaconGalleryRepo } from "@/infrastructure/repos/BeaconGalleryRepo";
import { removeDeletedBeaconMedia } from "@/application/services/BeaconGalleryRealtime";
import { createSupabaseBrowserClient, ensureAnonymousViewer } from "@/infrastructure/supabase/browser";

// Loads gallery metadata and refreshes on private Realtime media events.
export function useBeaconGallery(slug: string, enabled: boolean) {
  const [media, setMedia] = useState<BeaconMedia[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState(false);
  const [hasNewMedia, setHasNewMedia] = useState(false);
  const repositoryRef = useRef<BeaconGalleryRepo | null>(null);
  const mediaRef = useRef(media);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const firstLoadRef = useRef(true);
  mediaRef.current = media;

  const refresh = useCallback(async () => {
    const repository = repositoryRef.current;
    if (!repository || !enabledRef.current) return;
    try {
      const nextMedia = await repository.getMedia(slug);
      if (!enabledRef.current) return;
      if (!firstLoadRef.current && nextMedia.some((item) => !mediaRef.current.some((known) => known.id === item.id))) {
        setHasNewMedia(true);
      }
      firstLoadRef.current = false;
      mediaRef.current = nextMedia;
      setMedia(nextMedia);
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    if (!enabled) {
      mediaRef.current = [];
      setMedia([]);
      setHasNewMedia(false);
      setLoading(false);
      return;
    }
    setLoading(true);
    const client = createSupabaseBrowserClient();
    repositoryRef.current = new BeaconGalleryRepo();
    let cancelled = false;
    let isConnected = false;
    let channel: RealtimeChannel | undefined;
    const pollTimer = setInterval(() => {
      if (!isConnected) void refresh();
    }, 15_000);

    const removeMedia = (payload: unknown) => {
      const nextMedia = removeDeletedBeaconMedia(mediaRef.current, payload);
      if (nextMedia === mediaRef.current) return;
      mediaRef.current = [...nextMedia];
      setMedia(mediaRef.current);
    };

    const connect = async () => {
      try {
        await ensureAnonymousViewer(client);
        if (cancelled) return;
        channel = client.channel(`beacon:${slug}`, { config: { private: true } })
          .on("broadcast", { event: "media" }, ({ payload }) => {
            if (!isRecord(payload) || typeof payload.id !== "string" || !uuidPattern.test(payload.id)) return;
            if (payload.deleted === true) {
              removeMedia(payload);
            } else {
              void refresh();
            }
          }).on("broadcast", { event: "media_deleted" }, ({ payload }) => {
            removeMedia(payload);
          }).subscribe((status) => {
            if (cancelled) return;
            isConnected = status === "SUBSCRIBED";
            if (isConnected) void refresh();
          });
      } catch {
        isConnected = false;
      }
    };

    void refresh();
    void connect();
    return () => {
      cancelled = true;
      clearInterval(pollTimer);
      if (channel) void client.removeChannel(channel);
      repositoryRef.current = null;
    };
  }, [enabled, refresh, slug]);

  return { media: enabled ? media : [], loading, error, hasNewMedia, refresh, dismissNewMedia: () => setHasNewMedia(false) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
