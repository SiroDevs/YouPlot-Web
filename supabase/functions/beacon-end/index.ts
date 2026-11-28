// POST /functions/v1/beacon-end
// Auth: owner. Body: { beacon_id, retain_hours? }
//   retain_hours = 0  -> delete the beacon and everything attached to it now (files included)
//   otherwise         -> mark it ended and keep it viewable for retain_hours (capped by the plan)
import { admin, enforceRateLimit, ownedBeacon, planFor, requireUser } from "../_shared/clients.ts";
import { HttpError, handler, json, readJson } from "../_shared/http.ts";
import { int, uuid } from "../_shared/validate.ts";
import { removeFolder } from "../_shared/storage.ts";

Deno.serve(handler(["POST"], async (req) => {
  const user = await requireUser(req);
  const body = await readJson(req);
  const beaconId = uuid(body.beacon_id, "beacon_id");
  await enforceRateLimit(`end:${user.id}`, 30, 3600, 60);

  const beacon = await ownedBeacon(beaconId, user.id);
  const plan = await planFor(user.id);
  const retain = int(body.retain_hours, "retain_hours", { min: 0, max: 720, fallback: 168 })!;

  if (retain === 0) {
    const { error: closeError } = await admin.rpc("close_beacon_media_uploads", {
      p_owner_id: user.id,
      p_beacon_id: beaconId,
    });
    if (closeError) throw new HttpError(500, "internal_error");

    try {
      await removeFolder(beaconId);
    } catch (e) {
      console.error("beacon-end storage", e instanceof Error ? e.message : String(e));
      throw new HttpError(502, "storage_error");   // keep the row so the owner can retry
    }
    const { error } = await admin.from("beacons").delete().eq("id", beaconId);
    if (error) throw new HttpError(500, "internal_error");
    return json(req, { deleted: true });
  }

  if (beacon.status === "ended") {
    return json(req, { deleted: false, status: "ended", expires_at: beacon.expires_at });
  }

  const keepHours = Math.min(retain, plan.max_retain_hours);
  const expires = new Date(Date.now() + keepHours * 3600e3).toISOString();

  const { error } = await admin
    .from("beacons")
    .update({ status: "ended", ended_at: new Date().toISOString(), expires_at: expires })
    .eq("id", beaconId);
  if (error) throw new HttpError(500, "internal_error");

  return json(req, { deleted: false, status: "ended", expires_at: expires });
}));
