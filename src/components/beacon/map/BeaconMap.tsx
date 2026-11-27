"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import type { BeaconMedia, BeaconPoint, BeaconSnapshot } from "@/domain/models/entities/Beacon";
import { messages } from "@/lib/i18n/messages";
import { getBeaconMapPositions } from "./BeaconMapData";
import { addBeaconMapLayers, updateBeaconMapLayers } from "./BeaconMapLayers";
import { useBeaconMediaPins } from "./useBeaconMediaPins";

const copy = messages.en.viewer;
const staleAfterMs = 45_000;

// Shows a route, live trail, and latest position on a configurable MapLibre style.
export function BeaconMap({
  snapshot, points, media = [], onSelectMedia, focusedMediaId, serverClockOffsetMs
}: Readonly<{
  snapshot: BeaconSnapshot;
  points: BeaconPoint[];
  media?: BeaconMedia[];
  onSelectMedia?: (id: string) => void;
  focusedMediaId?: string | null;
  serverClockOffsetMs: number;
}>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const animationRef = useRef<number | null>(null);
  const mapLibreRef = useRef<typeof import("maplibre-gl") | null>(null);
  const initialFrameRef = useRef(false);
  const [mapState, setMapState] = useState<"loading" | "ready" | "error">("loading");
  const [following, setFollowing] = useState(true);
  const [now, setNow] = useState(Date.now());
  useBeaconMediaPins(mapRef.current, mapState === "ready", media, onSelectMedia, focusedMediaId);
  const styleUrl = process.env.NEXT_PUBLIC_MAP_STYLE_URL?.trim();
  const latestPoint = points.at(-1);
  const lastPointTime = snapshot.beacon.last_point_at ? Date.parse(snapshot.beacon.last_point_at) : 0;
  const elapsedSincePoint = Math.max(0, Math.floor((now + serverClockOffsetMs - lastPointTime) / 1000));
  const elapsedHours = Math.floor(elapsedSincePoint / 3600);
  const elapsedMinutes = Math.floor((elapsedSincePoint % 3600) / 60);
  const lastSeen = elapsedSincePoint < 60
    ? `${elapsedSincePoint} ${copy.secondsShort}`
    : elapsedSincePoint < 3600 ? `${elapsedMinutes} ${copy.minutesShort}`
      : elapsedMinutes > 0 ? `${elapsedHours} ${copy.hoursShort} ${elapsedMinutes} ${copy.minutesShort}`
        : `${elapsedHours} ${copy.hoursShort}`;
  const isStale = snapshot.beacon.status === "live" && lastPointTime > 0 &&
    now + serverClockOffsetMs - lastPointTime > staleAfterMs;
  const freshnessText = snapshot.beacon.status === "live"
    ? lastPointTime === 0 ? copy.waitingForLocation
      : isStale ? copy.locationLastSeen.replace("{elapsed}", lastSeen) : copy.locationCurrent
    : copy.status[snapshot.beacon.status];

  // Fits the map around all route and live positions.
  const frameKnownPositions = useCallback(() => {
    const map = mapRef.current;
    const mapLibre = mapLibreRef.current;
    if (!map || !mapLibre) return;
    const positions = getBeaconMapPositions(snapshot.beacon.route, points, media);
    if (positions.length === 0) return;
    if (positions.length === 1) {
      map.easeTo({ center: positions[0], zoom: 14, duration: 500 });
      return;
    }
    const bounds = positions.reduce((result, position) => result.extend(position), new mapLibre.LngLatBounds(positions[0], positions[0]));
    map.fitBounds(bounds, { padding: 48, maxZoom: 14, duration: 500 });
  }, [media, points, snapshot.beacon.route]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!styleUrl || !containerRef.current) return;
    let cancelled = false;
    let activeMap: MapLibreMap | null = null;

    async function initializeMap() {
      try {
        const mapLibre = await import("maplibre-gl");
        if (cancelled || !containerRef.current) return;
        mapLibre.setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).toString());
        mapLibreRef.current = mapLibre;
        activeMap = new mapLibre.Map({
          container: containerRef.current,
          style: styleUrl,
          center: [0, 0],
          zoom: 2,
          attributionControl: {}
        });
        mapRef.current = activeMap;
        activeMap.getCanvas().setAttribute("aria-label", copy.mapCanvasLabel);
        activeMap.on("dragstart", (event) => {
          if (event.originalEvent) setFollowing(false);
        });
        activeMap.once("load", () => {
          if (cancelled || !activeMap) return;
          addBeaconMapLayers(activeMap, snapshot.beacon.route, points);
          setMapState("ready");
        });
        activeMap.on("error", () => setMapState((current) => current === "loading" ? "error" : current));
      } catch {
        if (!cancelled) setMapState("error");
      }
    }

    void initializeMap();
    return () => {
      cancelled = true;
      markerRef.current?.remove();
      markerRef.current = null;
      activeMap?.remove();
      mapRef.current = null;
      mapLibreRef.current = null;
      initialFrameRef.current = false;
    };
  }, [styleUrl]);

  useEffect(() => {
    const map = mapRef.current;
    if (mapState !== "ready" || !map) return;
    updateBeaconMapLayers(map, snapshot.beacon.route, points);
    if (!initialFrameRef.current) {
      frameKnownPositions();
      initialFrameRef.current = true;
    }
  }, [frameKnownPositions, mapState, snapshot.beacon.route, points]);

  useEffect(() => {
    const map = mapRef.current;
    const mapLibre = mapLibreRef.current;
    if (mapState !== "ready" || !map || !mapLibre) return;
    if (!latestPoint) {
      markerRef.current?.remove();
      markerRef.current = null;
      return;
    }
    const isNewMarker = !markerRef.current;
    if (!markerRef.current) {
      const markerElement = document.createElement("div");
      markerElement.className = "beacon-map-live-marker";
      markerElement.setAttribute("role", "img");
      markerElement.setAttribute("aria-label", copy.livePosition);
      const direction = document.createElement("span");
      direction.className = "beacon-map-live-direction";
      markerElement.append(direction);
      markerRef.current = new mapLibre.Marker({ element: markerElement, rotationAlignment: "map" }).addTo(map);
    }
    const marker = markerRef.current;
    if (animationRef.current !== null) cancelAnimationFrame(animationRef.current);
    if (isNewMarker) {
      marker.setLngLat([latestPoint.lng, latestPoint.lat]);
    } else {
      const start = marker.getLngLat();
      const startedAt = performance.now();
      const previousPoint = points.at(-2);
      const recordedInterval = previousPoint
        ? Date.parse(latestPoint.recorded_at) - Date.parse(previousPoint.recorded_at) : 5000;
      const animationDuration = Math.max(500, Math.min(5000, recordedInterval || 5000));
      const animatePosition = (frameTime: number) => {
        const progress = Math.min((frameTime - startedAt) / animationDuration, 1);
        const eased = progress * (2 - progress);
        marker.setLngLat([
          start.lng + (latestPoint.lng - start.lng) * eased,
          start.lat + (latestPoint.lat - start.lat) * eased
        ]);
        if (progress < 1) animationRef.current = requestAnimationFrame(animatePosition);
        else animationRef.current = null;
      };
      animationRef.current = requestAnimationFrame(animatePosition);
    }
    const direction = markerRef.current.getElement().firstElementChild as HTMLElement | null;
    if (direction) direction.style.transform = `rotate(${latestPoint.bearing ?? 0}deg)`;
    if (following) map.easeTo({ center: [latestPoint.lng, latestPoint.lat], zoom: Math.max(14, map.getZoom()), duration: 700 });
    return () => {
      if (animationRef.current !== null) cancelAnimationFrame(animationRef.current);
    };
  }, [following, latestPoint, mapState, points]);

  const recenterMap = useCallback(() => {
    if (latestPoint && mapRef.current) {
      setFollowing(true);
      mapRef.current.easeTo({
        center: [latestPoint.lng, latestPoint.lat], zoom: Math.max(14, mapRef.current.getZoom()), duration: 500
      });
    } else {
      frameKnownPositions();
    }
  }, [frameKnownPositions, latestPoint]);

  if (!styleUrl) {
    return <section className="beacon-map-card" aria-labelledby="beacon-map-title">
      <h2 id="beacon-map-title">{copy.mapTitle}</h2>
      <p>{copy.mapStyleMissing}</p>
      <p className="beacon-map-freshness" role="status" aria-live="polite">{freshnessText}</p>
    </section>;
  }

  return <section className="beacon-map-card" aria-labelledby="beacon-map-title">
    <div className="beacon-map-heading">
      <h2 id="beacon-map-title">{copy.mapTitle}</h2>
      <div className="beacon-map-actions">
        <button type="button" onClick={recenterMap}>{copy.recenterMap}</button>
        <button type="button" aria-pressed={following} onClick={() => setFollowing((current) => !current)}>
          {following ? copy.followingLocation : copy.followLocation}
        </button>
      </div>
    </div>
    <div className="beacon-map-frame" aria-busy={mapState === "loading"}>
      <div ref={containerRef} className={`beacon-map-canvas ${mapState === "loading" ? "beacon-skeleton beacon-map-loading" : ""}`} />
      {mapState === "loading" && <p className="beacon-map-message" role="status">{copy.mapLoading}</p>}
      {mapState === "error" && <p className="beacon-map-message" role="status">{copy.mapUnavailable}</p>}
    </div>
    <p className="beacon-map-freshness" role="status" aria-live="polite">{freshnessText}</p>
    <p className="beacon-map-legend">{copy.mapLegend}</p>
  </section>;
}
