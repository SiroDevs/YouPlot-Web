import { createAdminClient } from "../_shared/admin.ts";
import { cleanupExpiredMediaReservations, purgeBeacon } from "../_shared/purge.ts";
import { constantTimeEqual } from "../_shared/tokens.ts";

const MAX_BEACONS_PER_RUN = 50;

// Purges expired beacons when called by the scheduled database job.
Deno.serve(async (request) => {
  if (request.method !== "POST") {
    return Response.json({ error: "method_not_allowed" }, { status: 405 });
  }
  const expectedSecret = Deno.env.get("BEACON_PURGE_SECRET");
  const providedSecret = request.headers.get("x-beacon-purge-secret");
  if (!expectedSecret) {
    return Response.json({ error: "server_configuration_error" }, { status: 503 });
  }
  if (!providedSecret || !constantTimeEqual(expectedSecret, providedSecret)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  let mediaReservationsCleaned = 0;
  try {
    mediaReservationsCleaned = await cleanupExpiredMediaReservations();
  } catch {
    return Response.json({ error: "media_reservation_cleanup_failed" }, { status: 503 });
  }
  const { error: staleError } = await admin.rpc("end_stale_beacons");
  if (staleError) {
    return Response.json({ error: "stale_beacon_update_failed" }, { status: 500 });
  }

  const { data: expired, error: queryError } = await admin
    .from("beacons")
    .select("id")
    .lte("expires_at", new Date().toISOString())
    .order("expires_at", { ascending: true })
    .limit(MAX_BEACONS_PER_RUN);
  if (queryError) {
    return Response.json({ error: "expired_beacon_lookup_failed" }, { status: 500 });
  }

  let purged = 0;
  let failed = 0;
  for (const beacon of expired ?? []) {
    try {
      await purgeBeacon(beacon.id);
      purged += 1;
    } catch {
      failed += 1;
      console.error("Beacon purge failed.");
    }
  }
  const status = failed > 0 ? 503 : 200;
  return Response.json({ purged, failed, media_reservations_cleaned: mediaReservationsCleaned }, { status });
});
