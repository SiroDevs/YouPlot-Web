"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ownerQueueSlug, type BeaconOwnerCredentials } from "@/application/dtos/BeaconBroadcasterDto";
import { BeaconBroadcasterError, BeaconBroadcasterRepo, type BeaconRetentionHours } from "@/infrastructure/repos/BeaconBroadcasterRepo";
import { BeaconOfflineQueue } from "@/infrastructure/repos/BeaconOfflineQueue";
import { useBeaconAccount } from "@/hooks/useBeaconAccount";
import { acquireWakeLock, FLUSH_INTERVAL_MILLIS, GEOLOCATION_OPTIONS, idleState, OWNER_SESSION_KEY,
  readOwnerSession, releaseWakeLock, saveOwnerSession, stopTracking, toBeaconPoint, toErrorCode,
  type WakeLockLike, type WebBeaconState } from "@/hooks/BroadcasterSupport";

// Coordinates location sharing, account authorization, and offline point delivery.
export function useBeaconBroadcaster() {
  const [state, setState] = useState<WebBeaconState>(idleState);
  const account = useBeaconAccount();
  const ownerRef = useRef<BeaconOwnerCredentials | null>(null);
  const repoRef = useRef<BeaconBroadcasterRepo | null>(null);
  const queueRef = useRef<BeaconOfflineQueue | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const wakeLockRef = useRef<WakeLockLike | null>(null);
  const flushLockRef = useRef(false);

  useEffect(() => {
    function clearDeletedAccount() {
      stopTracking(watchIdRef, wakeLockRef);
      ownerRef.current = null;
      setState(idleState);
    }
    window.addEventListener("youplot-account-deleted", clearDeletedAccount);
    return () => window.removeEventListener("youplot-account-deleted", clearDeletedAccount);
  }, []);

  const flushQueue = useCallback(async () => {
    const owner = ownerRef.current;
    const queue = queueRef.current;
    const repo = repoRef.current;
    if (!owner || !queue || !repo || !navigator.onLine || flushLockRef.current) return;
    flushLockRef.current = true;
    const queueKey = ownerQueueSlug(owner);
    try {
      const points = await queue.list(queueKey);
      if (points.length === 0) return;
      await repo.uploadPoints(owner.beaconId, points);
      await queue.remove(queueKey, points.map((point) => point.seq));
      const queuedCount = await queue.count(queueKey);
      setState((current) => ({ ...current, status: "tracking", queuedCount }));
    } catch (error) {
      const code = error instanceof BeaconBroadcasterError && error.status === 410 ? "beacon_unavailable" : toErrorCode(error);
      setState((current) => ({ ...current, status: code === "beacon_unavailable" ? "ended" : "offline", error: code }));
    } finally {
      flushLockRef.current = false;
    }
  }, []);

  const startTracking = useCallback(() => {
    const owner = ownerRef.current;
    if (!owner) return;
    if (!account.isAccountSignedIn) { setState((current) => ({ ...current, error: "account_required" })); return; }
    if (!window.isSecureContext) { setState((current) => ({ ...current, error: "secure_context_required" })); return; }
    if (!navigator.geolocation) { setState((current) => ({ ...current, error: "location_unavailable" })); return; }
    if (watchIdRef.current !== null) return;
    setState((current) => ({ ...current, status: navigator.onLine ? "tracking" : "offline", error: null }));
    watchIdRef.current = navigator.geolocation.watchPosition((position) => {
      const latestOwner = ownerRef.current;
      const queue = queueRef.current;
      if (!latestOwner || !queue) return;
      const point = toBeaconPoint(latestOwner.nextSequence++, position);
      saveOwnerSession(latestOwner);
      const queueKey = ownerQueueSlug(latestOwner);
      void queue.enqueue(queueKey, point).then(async () => {
        const queuedCount = await queue.count(queueKey);
        setState((current) => ({ ...current, queuedCount, status: navigator.onLine ? "tracking" : "offline" }));
        if (navigator.onLine) void flushQueue();
      });
    }, (error) => {
      if (error.code === error.PERMISSION_DENIED && watchIdRef.current !== null) {
        navigator.geolocation?.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      setState((current) => ({ ...current, status: error.code === error.PERMISSION_DENIED ? "resume" : current.status,
        error: error.code === error.PERMISSION_DENIED ? "location_permission_denied" : "location_temporarily_unavailable" }));
    }, GEOLOCATION_OPTIONS);
    void acquireWakeLock(wakeLockRef);
  }, [account.isAccountSignedIn, flushQueue]);

  const start = useCallback(async (alias: string) => {
    if (!account.isAccountSignedIn) { setState((current) => ({ ...current, error: "account_required" })); return; }
    if (ownerRef.current) { startTracking(); return; }
    setState((current) => ({ ...current, status: "starting", error: null }));
    try {
      repoRef.current ??= new BeaconBroadcasterRepo();
      const clientRef = readClientRef();
      const owner = await repoRef.current.create(alias, clientRef);
      ownerRef.current = owner;
      const queueKey = ownerQueueSlug(owner);
      const queued = await queueRef.current?.list(queueKey, Number.MAX_SAFE_INTEGER) ?? [];
      owner.nextSequence = Math.max(owner.nextSequence, ...queued.map((point) => point.seq + 1));
      saveOwnerSession(owner);
      setState({ status: "resume", shareUrl: owner.shareUrl, queuedCount: queued.length, error: null });
      startTracking();
    } catch (error) {
      setState((current) => ({ ...current, status: "idle", error: toErrorCode(error) }));
    }
  }, [account.isAccountSignedIn, startTracking]);

  const resetLink = useCallback(async () => {
    const owner = ownerRef.current;
    const repo = repoRef.current;
    if (!owner || !repo) return false;
    if (!navigator.onLine) { setState((current) => ({ ...current, error: "connect_to_reset" })); return false; }
    try {
      const rotated = await repo.resetLink(owner.beaconId);
      const updatedOwner = { ...owner, ...rotated };
      ownerRef.current = updatedOwner;
      saveOwnerSession(updatedOwner);
      setState((current) => ({ ...current, shareUrl: updatedOwner.shareUrl, error: null }));
      return true;
    } catch (error) {
      setState((current) => ({ ...current, error: toErrorCode(error) }));
      return false;
    }
  }, []);

  const end = useCallback(async (retentionHours: BeaconRetentionHours = 168): Promise<boolean> => {
    const owner = ownerRef.current;
    const repo = repoRef.current;
    const queue = queueRef.current;
    if (!owner || !repo) return false;
    if (!navigator.onLine) { setState((current) => ({ ...current, error: "connect_to_end" })); return false; }
    await flushQueue();
    const queueKey = ownerQueueSlug(owner);
    if (queue && await queue.count(queueKey) > 0) return false;
    try {
      await repo.end(owner.beaconId, retentionHours);
      if (queue) await queue.remove(queueKey, (await queue.list(queueKey, Number.MAX_SAFE_INTEGER)).map((point) => point.seq));
      ownerRef.current = null;
      try { sessionStorage.removeItem(OWNER_SESSION_KEY); } catch { /* The ended beacon is no longer resumed in this tab. */ }
      stopTracking(watchIdRef, wakeLockRef);
      setState((current) => ({ ...current, status: "ended", queuedCount: 0, error: null }));
      return true;
    } catch (error) { setState((current) => ({ ...current, error: toErrorCode(error) })); return false; }
  }, [flushQueue]);

  useEffect(() => {
    repoRef.current = new BeaconBroadcasterRepo();
    queueRef.current = new BeaconOfflineQueue();
    const queue = queueRef.current;
    const storedOwner = readOwnerSession();
    if (storedOwner) {
      ownerRef.current = storedOwner;
      setState({ status: "resume", shareUrl: storedOwner.shareUrl, queuedCount: 0, error: null });
      void queue.count(ownerQueueSlug(storedOwner)).then((queuedCount) => setState((current) => ({ ...current, queuedCount })));
    }
    const timer = setInterval(() => void flushQueue(), FLUSH_INTERVAL_MILLIS);
    const handleOnline = () => { void flushQueue(); startTracking(); };
    const handleOffline = () => setState((current) => ({ ...current, status: watchIdRef.current === null ? current.status : "offline" }));
    const handleVisibility = () => {
      if (document.visibilityState === "visible" && watchIdRef.current !== null) void acquireWakeLock(wakeLockRef);
      else void releaseWakeLock(wakeLockRef);
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      document.removeEventListener("visibilitychange", handleVisibility);
      stopTracking(watchIdRef, wakeLockRef);
    };
  }, [flushQueue, startTracking]);

  return { state, start, resume: startTracking, end, resetLink };
}

function readClientRef(): string {
  try {
    const existing = localStorage.getItem("youplot-web-beacon-client-ref");
    if (existing && /^web:[0-9a-f-]{36}$/i.test(existing)) return existing;
    const generated = `web:${crypto.randomUUID()}`;
    localStorage.setItem("youplot-web-beacon-client-ref", generated);
    return generated;
  } catch {
    return `web:${crypto.randomUUID()}`;
  }
}
