"use client";

import { useCallback, useState } from "react";
import type { BeaconSnapshot } from "@/domain/models/entities/Beacon";
import { BeaconSnapshotView } from "@/components/beacon/BeaconSnapshotView";
import { messages } from "@/lib/i18n/messages";
import { useBeaconLiveUpdates } from "@/hooks/useBeaconLiveUpdates";
import { BeaconChatPanel } from "@/components/beacon/BeaconChatPanel";
import { BeaconGallery } from "@/components/beacon/BeaconGallery";
import { useBeaconGallery } from "@/hooks/useBeaconGallery";

// Renders snapshot content with a live connection status for viewers.
export function BeaconLiveView({ snapshot }: Readonly<{ snapshot: BeaconSnapshot }>) {
  const { points, connection, liveState, serverClockOffsetMs } = useBeaconLiveUpdates(snapshot);
  const [selectedMediaId, setSelectedMediaId] = useState<string | null>(null);
  const [focusedMediaId, setFocusedMediaId] = useState<string | null>(null);
  const selectMedia = useCallback((id: string) => setSelectedMediaId(id || null), []);
  const showMediaOnMap = useCallback((id: string) => {
    setSelectedMediaId(id);
    setFocusedMediaId(id);
  }, []);
  const copy = messages.en.viewer;
  const liveSnapshot = {
    ...snapshot,
    beacon: { ...snapshot.beacon, ...liveState },
    points
  };
  const gallery = useBeaconGallery(snapshot.beacon.slug, liveSnapshot.beacon.gallery_enabled);

  return (
    <>
      <BeaconSnapshotView snapshot={liveSnapshot} media={gallery.media} onSelectMedia={selectMedia}
        focusedMediaId={focusedMediaId}
        serverClockOffsetMs={serverClockOffsetMs} />
      {liveSnapshot.beacon.chat_mode !== "off" && <BeaconChatPanel snapshot={liveSnapshot} />}
      <BeaconGallery gallery={gallery} enabled={liveSnapshot.beacon.gallery_enabled}
        selectedId={selectedMediaId} onSelectMedia={selectMedia} onShowMediaOnMap={showMediaOnMap} />
      {liveSnapshot.beacon.status !== "ended" && <p className="beacon-connection" role="status" aria-live="polite">
        {copy.connection[connection]}
      </p>}
    </>
  );
}
