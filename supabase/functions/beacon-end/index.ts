import { createAdminClient } from "../_shared/admin.ts";
import { corsHeaders, jsonResponse } from "../_shared/cors.ts";
import { purgeBeacon } from "../_shared/purge.ts";
import { readBearerToken, readJsonObject } from "../_shared/request.ts";
import { sha256Hex } from "../_shared/tokens.ts";

const MAX_BODY_BYTES = 1024;
const RETENTION_HOURS = new Set([0, 1, 24, 168]);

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
  if (Object.keys(parsed.value).some((key) => key !== "retain_hours")) {
    return jsonResponse({ error: "invalid_end_request" }, 400, headers);
  }
  const retainHours = parsed.value.retain_hours;
  if (typeof retainHours !== "number" || !RETENTION_HOURS.has(retainHours)) {
    return jsonResponse({ error: "invalid_retention" }, 400, headers);
  }

  const admin = createAdminClient();
  const { data: beacon, error: lookupError } = await admin
    .from("beacons")
    .select("id,status,expires_at")
    .eq("publish_token_hash", await sha256Hex(token))
    .maybeSingle();
  if (lookupError) return jsonResponse({ error: "beacon_lookup_failed" }, 500, headers);
  if (!beacon) return jsonResponse({ error: "unauthorized" }, 401, headers);

  const now = new Date();
  if (retainHours === 0) {
    if (beacon.status !== "ended") {
      const { error } = await admin.from("beacons").update({
        status: "ended",
        ended_at: now.toISOString(),
        expires_at: now.toISOString(),
      }).eq("id", beacon.id).neq("status", "ended");
      if (error) return jsonResponse({ error: "beacon_end_failed" }, 500, headers);
    }
    try {
      await purgeBeacon(beacon.id);
      return jsonResponse({ status: "ended", deleted: true }, 200, headers);
    } catch {
      return jsonResponse({ error: "purge_pending" }, 503, headers);
    }
  }

  if (beacon.status === "ended") {
    return jsonResponse({ status: "ended", expires_at: beacon.expires_at }, 200, headers);
  }
  if (new Date(beacon.expires_at).getTime() <= now.getTime()) {
    return jsonResponse({ error: "beacon_gone" }, 410, headers);
  }

  const expiresAt = new Date(now.getTime() + retainHours * 60 * 60 * 1000).toISOString();
  const { data: saved, error: endError } = await admin.from("beacons").update({
    status: "ended",
    ended_at: now.toISOString(),
    expires_at: expiresAt,
  }).eq("id", beacon.id).neq("status", "ended")
    .gt("expires_at", now.toISOString())
    .select("expires_at")
    .maybeSingle();
  if (endError) return jsonResponse({ error: "beacon_end_failed" }, 500, headers);
  if (!saved) return jsonResponse({ error: "beacon_gone" }, 410, headers);
  return jsonResponse({ status: "ended", expires_at: saved.expires_at }, 200, headers);
});
