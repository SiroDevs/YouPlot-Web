import { useEffect, useRef } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { BeaconPoint, BeaconRoute } from "@/domain/models/entities/Beacon";
import { updateBeaconMapLayers } from "./BeaconMapLayers";

type UseBeaconMapLayersOptions = {
  map: MapLibreMap | null;
  mapState: "loading" | "ready" | "error";
  route: BeaconRoute | null;
  points: BeaconPoint[];
  frameKnownPositions: () => void;
};

// Keeps the trail simplified for the current zoom while framing initial positions once.
export function useBeaconMapLayers({ map, mapState, route, points, frameKnownPositions }: UseBeaconMapLayersOptions) {
  const activeMapRef = useRef<MapLibreMap | null>(null);
  const initialFrameRef = useRef(false);

  useEffect(() => {
    if (activeMapRef.current !== map) {
      activeMapRef.current = map;
      initialFrameRef.current = false;
    }
    if (mapState !== "ready" || !map) return;
    const refreshMapLayers = () => updateBeaconMapLayers(map, route, points);
    refreshMapLayers();
    if (!initialFrameRef.current) {
      frameKnownPositions();
      initialFrameRef.current = true;
    }
    map.on("zoomend", refreshMapLayers);
    return () => {
      map.off("zoomend", refreshMapLayers);
    };
  }, [frameKnownPositions, map, mapState, points, route]);
}
