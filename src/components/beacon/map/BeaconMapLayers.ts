import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import type { BeaconPoint, BeaconRoute, BeaconWaypoint } from "@/domain/models/entities/Beacon";
import { buildActualTrail, buildPlannedRoute, buildWaypointPoints } from "./BeaconMapData";

const sourceIds = { planned: "beacon-planned", trail: "beacon-trail", waypoints: "beacon-waypoints" };

// Adds route, trail, and waypoint layers after the base style finishes loading.
export function addBeaconMapLayers(map: MapLibreMap, route: BeaconRoute | null, points: BeaconPoint[]) {
  map.addSource(sourceIds.planned, { type: "geojson", data: buildPlannedRoute(route) });
  map.addSource(sourceIds.trail, { type: "geojson", data: buildActualTrail(points, map.getZoom()) });
  map.addSource(sourceIds.waypoints, {
    type: "geojson", data: buildWaypointPoints(route?.waypoints)
  });
  map.addLayer({
    id: "beacon-planned-line", type: "line", source: sourceIds.planned,
    paint: { "line-color": "#6b8175", "line-width": 3, "line-dasharray": [2, 2] }
  });
  map.addLayer({
    id: "beacon-actual-line", type: "line", source: sourceIds.trail,
    paint: { "line-color": "#167647", "line-width": 4 }
  });
  map.addLayer({
    id: "beacon-waypoint-circles", type: "circle", source: sourceIds.waypoints,
    paint: { "circle-radius": 6, "circle-color": "#fff", "circle-stroke-color": "#315b47", "circle-stroke-width": 2 }
  });
  map.addLayer({
    id: "beacon-waypoint-labels", type: "symbol", source: sourceIds.waypoints,
    layout: { "text-field": ["get", "label"], "text-offset": [0, 1.1], "text-size": 12 },
    paint: { "text-color": "#17211d", "text-halo-color": "#fff", "text-halo-width": 1 }
  });
}

// Replaces the client-side GeoJSON for each newly received beacon snapshot.
export function updateBeaconMapLayers(map: MapLibreMap, route: BeaconRoute | null, points: BeaconPoint[]) {
  getSource(map, sourceIds.planned)?.setData(buildPlannedRoute(route));
  getSource(map, sourceIds.trail)?.setData(buildActualTrail(points, map.getZoom()));
  getSource(map, sourceIds.waypoints)?.setData(buildWaypointPoints(route?.waypoints));
}

// Returns a source only when it supports GeoJSON updates.
function getSource(map: MapLibreMap, sourceId: string): GeoJSONSource | undefined {
  const source = map.getSource(sourceId);
  return source?.type === "geojson" ? source as GeoJSONSource : undefined;
}
