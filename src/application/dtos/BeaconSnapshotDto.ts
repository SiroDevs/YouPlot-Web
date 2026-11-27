import type {
  BeaconPoint,
  BeaconSnapshot,
  BeaconStats,
  BeaconSummary,
  BeaconRoute
} from "@/domain/models/entities/Beacon";

type DataRecord = Record<string, unknown>;

// Checks that untrusted data is a plain JSON object.
function isRecord(value: unknown): value is DataRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Checks that a value is a finite number.
function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

// Checks a coordinate pair before it reaches the viewer.
function isCoordinate(latitude: unknown, longitude: unknown): boolean {
  return isFiniteNumber(latitude) && isFiniteNumber(longitude) &&
    latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180;
}

// Converts one snapshot point only when every required field is valid.
function parsePoint(value: unknown): BeaconPoint | null {
  if (!isRecord(value) || !Number.isSafeInteger(value.seq) || (value.seq as number) < 1) return null;
  if (typeof value.recorded_at !== "string" || !Number.isFinite(Date.parse(value.recorded_at))) return null;
  if (!isCoordinate(value.lat, value.lng)) return null;
  const optionalNumbers = [value.accuracy, value.speed, value.bearing, value.altitude];
  if (optionalNumbers.some((field) => field !== null && !isFiniteNumber(field))) return null;
  const battery = value.battery ?? null;
  if (battery !== null && (!Number.isInteger(battery) || (battery as number) < 0 || (battery as number) > 100)) return null;
  return {
    seq: value.seq as number,
    recorded_at: value.recorded_at,
    lat: value.lat as number,
    lng: value.lng as number,
    accuracy: value.accuracy as number | null,
    speed: value.speed as number | null,
    bearing: value.bearing as number | null,
    altitude: value.altitude as number | null,
    battery: battery as number | null
  };
}

// Maps a private Realtime point event into the stable viewer point shape.
export function parseRealtimeBeaconPoint(value: unknown): BeaconPoint | null {
  if (!isRecord(value)) return null;
  return parsePoint({
    seq: value.seq,
    recorded_at: value.recorded_at ?? value.t,
    lat: value.lat,
    lng: value.lng,
    accuracy: value.accuracy ?? value.acc ?? null,
    speed: value.speed ?? value.spd ?? null,
    bearing: value.bearing ?? value.brg ?? null,
    altitude: value.altitude ?? value.alt ?? null,
    battery: value.battery ?? value.bat ?? null
  });
}

// Converts a bounded point array returned by a snapshot or backfill RPC.
export function parseBeaconPoints(value: unknown): BeaconPoint[] | null {
  if (!Array.isArray(value) || value.length > 1000) return null;
  const points = value.map(parsePoint);
  return points.some((point) => point === null) ? null : points as BeaconPoint[];
}

// Validates optional route geometry and waypoint metadata.
function parseRoute(value: unknown): BeaconRoute | null {
  if (value === null) return null;
  if (!isRecord(value)) return null;
  const route: BeaconRoute = {};
  if (value.polyline !== undefined) {
    if (!Array.isArray(value.polyline) || value.polyline.some((pair) =>
      !Array.isArray(pair) || pair.length !== 2 || !isCoordinate(pair[0], pair[1]))) return null;
    route.polyline = value.polyline as [number, number][];
  }
  if (value.waypoints !== undefined) {
    if (!Array.isArray(value.waypoints)) return null;
    const waypoints = value.waypoints.map((waypoint) => {
      if (!isRecord(waypoint) || typeof waypoint.name !== "string" ||
        !isCoordinate(waypoint.lat, waypoint.lng)) return null;
      if (waypoint.eta !== undefined && typeof waypoint.eta !== "string") return null;
      if (waypoint.order !== undefined && !isFiniteNumber(waypoint.order)) return null;
      return {
        name: waypoint.name,
        lat: waypoint.lat as number,
        lng: waypoint.lng as number,
        ...(typeof waypoint.eta === "string" ? { eta: waypoint.eta } : {}),
        ...(isFiniteNumber(waypoint.order) ? { order: waypoint.order } : {})
      };
    });
    if (waypoints.some((waypoint) => waypoint === null)) return null;
    route.waypoints = waypoints as NonNullable<BeaconRoute["waypoints"]>;
  }
  return route;
}

// Converts only the supported numeric and textual beacon statistics.
function parseStats(value: unknown): BeaconStats | null {
  if (value === null) return null;
  if (!isRecord(value)) return null;
  const stats: BeaconStats = {};
  for (const key of ["dist_km", "elapsed_s", "eta_ms", "plan_day"] as const) {
    const field = value[key];
    if (field !== undefined) {
      if (!isFiniteNumber(field) || field < 0) return null;
      if (key === "eta_ms" && !Number.isFinite(new Date(field).getTime())) return null;
      stats[key] = field;
    }
  }
  if (value.next_wp !== undefined) {
    if (value.next_wp !== null && typeof value.next_wp !== "string") return null;
    stats.next_wp = value.next_wp;
  }
  return stats;
}

// Validates the public beacon fields returned by get_beacon_snapshot.
function parseBeacon(value: unknown, expectedSlug: string): BeaconSummary | null {
  if (!isRecord(value) || value.slug !== expectedSlug || typeof value.alias !== "string" ||
    value.alias.trim().length === 0 || value.alias.length > 32) return null;
  if (!(value.status === "live" || value.status === "paused" || value.status === "ended")) return null;
  const chatMode = value.chat_mode ?? "off";
  if (!(chatMode === "off" || chatMode === "owner_only" || chatMode === "viewers")) return null;
  if (typeof value.gallery_enabled !== "boolean") return null;
  if (typeof value.show_speed !== "boolean" || !Number.isSafeInteger(value.last_seq) ||
    (value.last_seq as number) < 0) return null;
  if (typeof value.started_at !== "string" || !Number.isFinite(Date.parse(value.started_at))) return null;
  for (const date of [value.last_point_at, value.paused_at ?? null, value.ended_at]) {
    if (date !== null && (typeof date !== "string" || !Number.isFinite(Date.parse(date)))) return null;
  }
  if (value.title !== null && (typeof value.title !== "string" || value.title.length > 80)) return null;
  if (value.sport !== null && typeof value.sport !== "string") return null;
  const route = parseRoute(value.route);
  const stats = parseStats(value.stats);
  if ((value.route !== null && route === null) || (value.stats !== null && stats === null)) return null;
  return {
    slug: expectedSlug,
    alias: value.alias,
    title: value.title,
    sport: value.sport,
    status: value.status,
    chat_mode: chatMode,
    gallery_enabled: value.gallery_enabled,
    route,
    stats,
    show_speed: value.show_speed,
    last_seq: value.last_seq as number,
    last_point_at: value.last_point_at as string | null,
    paused_at: (value.paused_at ?? null) as string | null,
    started_at: value.started_at,
    ended_at: value.ended_at as string | null
  };
}

// Validates a complete viewer snapshot and rejects snapshots for another link.
export function parseBeaconSnapshot(value: unknown, expectedSlug: string): BeaconSnapshot | null {
  if (!isRecord(value)) return null;
  const beacon = parseBeacon(value.beacon, expectedSlug);
  const points = parseBeaconPoints(value.points);
  if (!beacon || !points || points.some((point, index) =>
    point.seq > beacon.last_seq || (index > 0 && point.seq <= points[index - 1].seq))) return null;
  return { beacon, points };
}
