import type { FeatureCollection, Geometry, GeoJsonProperties } from "geojson";
import type { BeaconMedia, BeaconPoint, BeaconRoute, BeaconWaypoint } from "@/domain/models/entities/Beacon";
import { messages } from "@/lib/i18n/messages";

export type BeaconMapCollection = FeatureCollection<Geometry, GeoJsonProperties>;
type Position = [number, number];

// Converts Android latitude-longitude route pairs into map longitude-latitude pairs.
export function buildPlannedRoute(route: BeaconRoute | null): BeaconMapCollection {
  const coordinates = route?.polyline?.map(([latitude, longitude]) => [longitude, latitude] as Position) ?? [];
  return lineCollection(coordinates);
}

// Builds a bounded live trail and simplifies it after it exceeds two thousand points.
export function buildActualTrail(points: BeaconPoint[], zoom = 14): BeaconMapCollection {
  const coordinates = points.map((point) => [point.lng, point.lat] as Position);
  const zoomLevel = Math.max(0, Math.min(24, zoom));
  const tolerance = 0.00001 * 2 ** (14 - zoomLevel);
  return lineCollection(coordinates.length > 2000
    ? simplifyToLimit(coordinates, 2000, tolerance) : coordinates);
}

// Converts saved waypoints to labeled GeoJSON features.
export function buildWaypointPoints(waypoints: BeaconWaypoint[] = []): BeaconMapCollection {
  return {
    type: "FeatureCollection",
    features: waypoints.map((waypoint, index) => {
      const eta = formatWaypointEta(waypoint.eta);
      return {
        type: "Feature",
        geometry: { type: "Point", coordinates: [waypoint.lng, waypoint.lat] },
        properties: {
          name: waypoint.name,
          label: eta ? `${waypoint.name} · ${messages.en.viewer.etaShort} ${eta}` : waypoint.name,
          order: waypoint.order ?? index + 1
        }
      };
    })
  };
}

// Formats an ISO waypoint ETA in the viewer locale while preserving other labels.
function formatWaypointEta(value?: string): string | null {
  if (!value) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp)
    ? new Intl.DateTimeFormat(messages.en.locale, { hour: "numeric", minute: "2-digit" }).format(timestamp)
    : value;
}

// Collects all known positions for initial framing and recentering.
export function getBeaconMapPositions(route: BeaconRoute | null, points: BeaconPoint[], media: BeaconMedia[] = []): Position[] {
  const planned = route?.polyline?.map(([latitude, longitude]) => [longitude, latitude] as Position) ?? [];
  const waypoints = route?.waypoints?.map((waypoint) => [waypoint.lng, waypoint.lat] as Position) ?? [];
  const actual = points.map((point) => [point.lng, point.lat] as Position);
  const pins = media.flatMap((item) => item.lat === null || item.lng === null ? [] : [[item.lng, item.lat] as Position]);
  return [...planned, ...waypoints, ...actual, ...pins].filter(([longitude, latitude]) =>
    Number.isFinite(longitude) && Number.isFinite(latitude));
}

// Wraps an optional coordinate line in a valid GeoJSON collection.
function lineCollection(coordinates: Position[]): BeaconMapCollection {
  return {
    type: "FeatureCollection",
    features: coordinates.length < 2 ? [] : [{
      type: "Feature",
      geometry: { type: "LineString", coordinates },
      properties: {}
    }]
  };
}

// Reduces a trail to a point limit with distance-based simplification.
function simplifyToLimit(coordinates: Position[], maximum: number, initialTolerance: number): Position[] {
  let tolerance = initialTolerance;
  let simplified = radialSimplify(coordinates, tolerance);
  while (simplified.length > maximum && tolerance < 1) {
    tolerance *= 2;
    simplified = radialSimplify(coordinates, tolerance);
  }
  if (simplified.length <= maximum) return simplified;
  const stride = Math.ceil((coordinates.length - 2) / (maximum - 2));
  return [coordinates[0], ...coordinates.filter((_, index) => index > 0 && index < coordinates.length - 1 && index % stride === 0), coordinates.at(-1)!];
}

// Keeps route turns while discarding nearby breadcrumb coordinates.
function radialSimplify(coordinates: Position[], tolerance: number): Position[] {
  const toleranceSquared = tolerance * tolerance;
  const simplified = [coordinates[0]];
  for (let index = 1; index < coordinates.length - 1; index += 1) {
    const previous = simplified.at(-1)!;
    const current = coordinates[index];
    if ((current[0] - previous[0]) ** 2 + (current[1] - previous[1]) ** 2 > toleranceSquared) {
      simplified.push(current);
    }
  }
  simplified.push(coordinates.at(-1)!);
  return simplified;
}
