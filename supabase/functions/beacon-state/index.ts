import { createAdminClient } from "../_shared/admin.ts";
import { corsHeaders, jsonResponse } from "../_shared/cors.ts";
import { readBearerToken, readJsonObject } from "../_shared/request.ts";
import { sha256Hex } from "../_shared/tokens.ts";

const MAX_BODY_BYTES = 16 * 1024;
const MAX_ELAPSED_SECONDS = 31_536_000;
const MAX_ROUTE_DISTANCE_KM = 1_000_000;
const ALLOWED_STATS = new Set([
  "dist_km", "elapsed_s", "eta_ms", "next_wp", "plan_day", "plan_days",
]);

// Validates and normalizes the stats object exposed to viewers.
function parseStats(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  if (Object.keys(source).some((key) => !ALLOWED_STATS.has(key))) return null;

  const normalized: Record<string, unknown> = {};
  const numericBounds: Record<string, [number, number, boolean]> = {
    dist_km: [0, MAX_ROUTE_DISTANCE_KM, false],
    elapsed_s: [0, MAX_ELAPSED_SECONDS, true],
    eta_ms: [0, Number.MAX_SAFE_INTEGER, true],
    plan_day: [1, 365, true],
    plan_days: [1, 365, true],
  };
  for (const [key, [minimum, maximum, integer]] of Object.entries(numericBounds)) {
    const item = source[key];
    if (item === undefined) continue;
    if (key === "eta_ms" && item === null) {
      normalized[key] = null;
      continue;
    }
    if (typeof item !== "number" || !Number.isFinite(item)
      || item < minimum || item > maximum || (integer && !Number.isSafeInteger(item))) {
      return null;
    }
    normalized[key] = item;
  }

  const nextWaypoint = source.next_wp;
  if (nextWaypoint !== undefined) {
    if (nextWaypoint !== null && (typeof nextWaypoint !== "string" || nextWaypoint.length > 80)) {
      return null;
    }
    normalized.next_wp = typeof nextWaypoint === "string"
      ? nextWaypoint.replace(/[\u0000-\u001f\u007f]/g, "").trim()
      : null;
  }
  return normalized;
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

  if (Object.keys(parsed.value).some((key) => key !== "status" && key !== "stats")) {
    return jsonResponse({ error: "invalid_state" }, 400, headers);
  }
  const beaconStatus = parsed.value.status;
  if (beaconStatus !== "live" && beaconStatus !== "paused") {
    return jsonResponse({ error: "invalid_status" }, 400, headers);
  }
  let stats: Record<string, unknown> | null | undefined;
  if (Object.hasOwn(parsed.value, "stats")) {
    stats = parsed.value.stats === null ? null : parseStats(parsed.value.stats) ?? undefined;
    if (stats === undefined) return jsonResponse({ error: "invalid_stats" }, 400, headers);
  }

  const admin = createAdminClient();
  const { data: beacon, error: lookupError } = await admin
    .from("beacons")
    .select("id,status,expires_at")
    .eq("publish_token_hash", await sha256Hex(token))
    .maybeSingle();
  if (lookupError) return jsonResponse({ error: "beacon_lookup_failed" }, 500, headers);
  if (!beacon) return jsonResponse({ error: "unauthorized" }, 401, headers);
  if (beacon.status === "ended" || new Date(beacon.expires_at).getTime() <= Date.now()) {
    return jsonResponse({ error: "beacon_gone" }, 410, headers);
  }

  const update: Record<string, unknown> = {
    status: beaconStatus,
    paused_at: beaconStatus === "paused" ? new Date().toISOString() : null,
  };
  if (stats !== undefined) update.stats = stats;
  const { data: saved, error: updateError } = await admin
    .from("beacons")
    .update(update)
    .eq("id", beacon.id)
    .neq("status", "ended")
    .gt("expires_at", new Date().toISOString())
    .select("status")
    .maybeSingle();
  if (updateError) return jsonResponse({ error: "beacon_update_failed" }, 500, headers);
  if (!saved) return jsonResponse({ error: "beacon_gone" }, 410, headers);
  return jsonResponse({ status: saved.status }, 200, headers);
});
