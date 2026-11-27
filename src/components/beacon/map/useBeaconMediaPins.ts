"use client";

import { useEffect } from "react";
import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import type { BeaconMedia } from "@/domain/models/entities/Beacon";
import { messages } from "@/lib/i18n/messages";

// Adds accessible photo markers and opens the matching gallery photo on click.
export function useBeaconMediaPins(
  map: MapLibreMap | null,
  ready: boolean,
  media: BeaconMedia[],
  onSelectMedia?: (id: string) => void,
  focusedMediaId?: string | null,
) {
  useEffect(() => {
    if (!map || !ready || !onSelectMedia) return;
    const activeMap = map;
    const selectMedia = onSelectMedia;
    let cancelled = false;
    const markers: Marker[] = [];

    async function addMarkers() {
      const mapLibre = await import("maplibre-gl");
      if (cancelled) return;
      media.forEach((item) => {
        if (item.lat === null || item.lng === null) return;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "beacon-map-media-pin";
        button.setAttribute("aria-label", messages.en.viewer.galleryPhotoPin);
        const image = document.createElement("img");
        image.src = item.url;
        image.alt = "";
        image.loading = "lazy";
        image.decoding = "async";
        button.append(image);
        button.addEventListener("click", () => selectMedia(item.id));
        const marker = new mapLibre.Marker({ element: button, anchor: "bottom" })
          .setLngLat([item.lng, item.lat]).addTo(activeMap);
        marker.getElement().classList.add("beacon-map-media-marker");
        markers.push(marker);
      });
    }

    void addMarkers();
    return () => {
      cancelled = true;
      markers.forEach((marker) => marker.remove());
    };
  }, [map, media, onSelectMedia, ready]);

  useEffect(() => {
    const mediaPin = media.find((item) => item.id === focusedMediaId);
    if (!map || !ready || !mediaPin || mediaPin.lat === null || mediaPin.lng === null) return;
    map.easeTo({ center: [mediaPin.lng, mediaPin.lat], zoom: 16, duration: 500 });
  }, [focusedMediaId, map, media, ready]);
}
