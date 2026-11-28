"use client";

import { useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import type { BeaconLiveState, BeaconPoint, BeaconSnapshot } from "@/domain/models/entities/Beacon";
import { parseRealtimeBeaconPoint } from "@/application/dtos/BeaconSnapshotDto";
import { BeaconLiveRepo } from "@/infrastructure/repos/BeaconLiveRepo";
import { createSupabaseBrowserClient, ensureAnonymousViewer } from "@/infrastructure/supabase/browser";

export type BeaconConnectionState = "connecting" | "realtime" | "polling";

// Keeps the viewer current with deduplicated Realtime points and RPC backfill.
export function useBeaconLiveUpdates(snapshot: BeaconSnapshot) {
  const [points, setPoints] = useState(snapshot.points);
  const [connection, setConnection] = useState<BeaconConnectionState>("connecting");
  const [liveState, setLiveState] = useState<BeaconLiveState>({
    status: snapshot.beacon.status,
    chat_mode: snapshot.beacon.chat_mode,
    last_point_at: snapshot.beacon.last_point_at,
    paused_at: snapshot.beacon.paused_at,
    ended_at: snapshot.beacon.ended_at,
    gallery_enabled: snapshot.beacon.gallery_enabled,
    stats: snapshot.beacon.stats,
    delay_seconds: snapshot.beacon.delay_seconds,
    server_now: new Date().toISOString()
  });
  const [serverClockOffsetMs, setServerClockOffsetMs] = useState(0);
  const lastSequence = useRef(snapshot.beacon.last_seq);

  useEffect(() => {
    const client = createSupabaseBrowserClient();
    const repository = new BeaconLiveRepo(client);
    const knownSequences = new Set(snapshot.points.map((point) => point.seq));
    let channel: RealtimeChannel | undefined;
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let historyTimer: ReturnType<typeof setTimeout> | undefined;
    const stateTimer: ReturnType<typeof setInterval> = setInterval(() => void refreshLiveState(), 15_000);
    let retryCount = 0;
    let channelGeneration = 0;
    let connecting = false;
    let cancelled = false;
    let beaconEnded = snapshot.beacon.status === "ended";
    let pollingEnabled = false;
    let historyLoading = false;
    let historyComplete = false;
    let historySequence = 0;
    const historyEndSequence = (snapshot.points[0]?.seq ?? snapshot.beacon.last_seq + 1) - 1;

    // Refreshes status and server time without loading the full point snapshot.
    async function refreshLiveState() {
      try {
        const state = await repository.getLiveState(snapshot.beacon.slug);
        if (!state || cancelled) return;
        setLiveState(state);
        setServerClockOffsetMs(Date.parse(state.server_now) - Date.now());
        if (state.status === "ended" && !beaconEnded) {
          beaconEnded = true;
          pollingEnabled = false;
          stopPolling();
          clearRetry();
          channelGeneration += 1;
          if (channel) void client.removeChannel(channel);
          channel = undefined;
        }
      } catch {
        // Keep the last confirmed state until the next refresh.
      }
    }

    // Adds unseen sequence values and sorts them for stable trail rendering.
    const mergePoints = (incoming: BeaconPoint[]) => {
      if (cancelled) return;
      const freshPoints = incoming.filter((point) => !knownSequences.has(point.seq));
      if (freshPoints.length === 0) return;
      freshPoints.forEach((point) => knownSequences.add(point.seq));
      lastSequence.current = Math.max(lastSequence.current, ...freshPoints.map((point) => point.seq));
      setPoints((current) => [...current, ...freshPoints].sort((left, right) => left.seq - right.seq));
    };

    // Stops the pending periodic point request.
    const stopPolling = () => {
      if (pollTimer) clearTimeout(pollTimer);
      pollTimer = undefined;
    };

    // Starts jittered polling while Realtime is unavailable.
    const schedulePolling = () => {
      if (cancelled || beaconEnded) return;
      pollingEnabled = true;
      setConnection("polling");
      if (pollTimer) return;
      pollTimer = setTimeout(async () => {
        pollTimer = undefined;
        await backfill();
        if (pollingEnabled) schedulePolling();
      }, 5000 + Math.random() * 3000);
    };

    // Fetches missed point sequences from the database source of truth.
    async function backfill() {
      try {
        mergePoints(await repository.getPointsSince(snapshot.beacon.slug, lastSequence.current));
      } catch {
        schedulePolling();
      }
    }

    // Loads older sequence pages to reconstruct the complete trail.
    async function loadHistory() {
      if (cancelled || historyLoading || historyComplete) return;
      if (historyEndSequence <= 0) {
        historyComplete = true;
        return;
      }
      historyLoading = true;
      try {
        while (!cancelled && historySequence < historyEndSequence) {
          const page = await repository.getPointsSince(snapshot.beacon.slug, historySequence);
          if (cancelled) return;
          if (page.length === 0) break;
          mergePoints(page.filter((point) => point.seq <= historyEndSequence));
          const nextSequence = page.at(-1)?.seq ?? historySequence;
          if (nextSequence <= historySequence) break;
          historySequence = nextSequence;
          if (page.length < 1000) break;
        }
        historyComplete = true;
      } catch {
        if (!cancelled) historyTimer = setTimeout(() => void loadHistory(), 5000);
      } finally {
        historyLoading = false;
      }
    }

    // Cancels a pending Realtime reconnect attempt.
    const clearRetry = () => {
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = undefined;
    };

    // Retries private-channel authorization with bounded exponential delay.
    const scheduleReconnect = () => {
      if (cancelled || beaconEnded || retryTimer) return;
      const delay = Math.min(5000 * 2 ** retryCount, 60000);
      retryCount += 1;
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        const previousChannel = channel;
        channel = undefined;
        channelGeneration += 1;
        if (previousChannel) void client.removeChannel(previousChannel).finally(connect);
        else void connect();
      }, delay);
    };

    // Authenticates the viewer and joins the private point channel.
    async function connect() {
      if (cancelled || beaconEnded || connecting) return;
      connecting = true;
      setConnection("connecting");
      try {
        await ensureAnonymousViewer(client);
        if (cancelled || beaconEnded) return;
        const generation = ++channelGeneration;
        channel = client.channel(`beacon:${snapshot.beacon.slug}`, {
          config: { private: true }
        }).on("broadcast", { event: "point" }, ({ payload }) => {
          const point = parseRealtimeBeaconPoint(payload);
          if (!point) return;
          if (point.seq > lastSequence.current + 1) {
            void backfill().then(() => mergePoints([point]));
          } else {
            mergePoints([point]);
          }
        }).on("broadcast", { event: "state" }, ({ payload }) => {
          if (!cancelled && typeof payload?.gallery_enabled === "boolean") {
            setLiveState((current) => ({ ...current, gallery_enabled: payload.gallery_enabled }));
          }
        }).subscribe((status) => {
          if (cancelled || generation !== channelGeneration) return;
          if (status === "SUBSCRIBED") {
            retryCount = 0;
            clearRetry();
            pollingEnabled = false;
            setConnection("realtime");
            stopPolling();
            void backfill();
          } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
            schedulePolling();
            scheduleReconnect();
          }
        });
      } catch {
        schedulePolling();
        scheduleReconnect();
      } finally {
        connecting = false;
      }
    }

    void refreshLiveState();
    void loadHistory();
    void connect();
    return () => {
      cancelled = true;
      clearInterval(stateTimer);
      stopPolling();
      clearRetry();
      if (historyTimer) clearTimeout(historyTimer);
      channelGeneration += 1;
      if (channel) void client.removeChannel(channel);
    };
  }, [snapshot]);

  return { points, connection, liveState, serverClockOffsetMs };
}
