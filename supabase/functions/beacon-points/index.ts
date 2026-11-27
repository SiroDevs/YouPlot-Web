import { createAdminClient } from "../_shared/admin.ts";
import { corsHeaders, jsonResponse } from "../_shared/cors.ts";
import { readBearerToken, readJsonObject } from "../_shared/request.ts";
import { sha256Hex } from "../_shared/tokens.ts";

const MAX_BODY_BYTES = 64 * 1024;
const MAX_POINTS = 100;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_FUTURE_MS = 5 * 60 * 1000;

type IncomingPoint = {
  seq: number;
  t: number;
  lat: number;
  lng: number;
  acc?: number;
  spd?: number;
  brg?: number;
  alt?: number;
  bat?: number;
};

function validOptionalNumber(value: unknown): value is number | undefined {
  return value === undefined || (typeof value === "number" && Number.isFinite(value));
}

function isValidPoint(value: unknown, now: number): value is IncomingPoint {
  if (!value || typeof value !== "object") return false;

  const point = value as Record<string, unknown>;
  return Number.isSafeInteger(point.seq) && Number(point.seq) > 0
    && Number.isSafeInteger(point.t) && Number(point.t) >= now - MAX_AGE_MS
    && Number(point.t) <= now + MAX_FUTURE_MS
    && typeof point.lat === "number" && Number.isFinite(point.lat) && Math.abs(point.lat) <= 90
    && typeof point.lng === "number" && Number.isFinite(point.lng) && Math.abs(point.lng) <= 180
    && validOptionalNumber(point.acc) && validOptionalNumber(point.spd)
    && validOptionalNumber(point.brg) && validOptionalNumber(point.alt)
    && (point.bat === undefined || (Number.isInteger(point.bat) && Number(point.bat) >= 0 && Number(point.bat) <= 100));
}

Deno.serve(async (request) => {
  const headers = corsHeaders(request.headers.get("origin"));

  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405, headers);

  const token = readBearerToken(request);
  if (!token) return jsonResponse({ error: "unauthorized" }, 401, headers);

  const parsed = await readJsonObject(request, MAX_BODY_BYTES);
  if (!parsed.ok) {
    const status = parsed.error === "body_too_large" ? 413 : 400;
    return jsonResponse({ error: parsed.error }, status, headers);
  }
  const payload = parsed.value as { points?: unknown };

  if (!Array.isArray(payload.points) || payload.points.length > MAX_POINTS) {
    return jsonResponse({ error: "invalid_points_batch" }, 400, headers);
  }

  const admin = createAdminClient();
  const { data: beacon, error: beaconError } = await admin
    .from("beacons")
    .select("id,status,expires_at")
    .eq("publish_token_hash", await sha256Hex(token))
    .maybeSingle();

  if (beaconError) return jsonResponse({ error: "beacon_lookup_failed" }, 500, headers);
  if (!beacon) return jsonResponse({ error: "unauthorized" }, 401, headers);
  if (beacon.status === "ended" || new Date(beacon.expires_at).getTime() <= Date.now()) {
    return jsonResponse({ error: "beacon_gone" }, 410, headers);
  }
  if (beacon.status === "paused") return jsonResponse({ error: "beacon_paused" }, 409, headers);

  const now = Date.now();
  const points = payload.points.filter((point): point is IncomingPoint => isValidPoint(point, now));
  if (points.length === 0) return jsonResponse({ accepted: 0 }, 200, headers);

  const { data: accepted, error } = await admin.rpc("ingest_points", {
    p_beacon: beacon.id,
    p_points: points.map((point) => ({
      seq: point.seq,
      t: point.t,
      lat: point.lat,
      lng: point.lng,
      acc: point.acc ?? null,
      spd: point.spd ?? null,
      brg: point.brg ?? null,
      alt: point.alt ?? null,
      bat: point.bat ?? null
    }))
  });

  if (error) return jsonResponse({ error: "point_ingest_failed" }, 500, headers);
  if (typeof accepted !== "number" || !Number.isSafeInteger(accepted)) {
    return jsonResponse({ error: "point_ingest_failed" }, 500, headers);
  }
  if (accepted < 0) {
    const retryAfterSeconds = Math.abs(accepted);
    if (retryAfterSeconds > 60) return jsonResponse({ error: "point_ingest_failed" }, 500, headers);
    return jsonResponse(
      { error: "point_rate_limited" },
      429,
      { ...headers, "Retry-After": String(retryAfterSeconds) },
    );
  }
  if (accepted > points.length) return jsonResponse({ error: "point_ingest_failed" }, 500, headers);
  return jsonResponse({ accepted }, 200, headers);
});
