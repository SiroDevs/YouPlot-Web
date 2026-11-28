// POST /functions/v1/beacon-media-delete
// Auth: owner. Body: { beacon_id, media_id }. Soft-deletes the row (viewers are told via Realtime)
// and removes the files from Storage.
import { admin, enforceRateLimit, ownedBeacon, requireUser } from "../_shared/clients.ts";
import { HttpError, handler, json, readJson } from "../_shared/http.ts";
import { uuid } from "../_shared/validate.ts";
import { BUCKET } from "../_shared/storage.ts";

Deno.serve(handler(["POST"], async (req) => {
  const user = await requireUser(req);
  const body = await readJson(req);
  const beaconId = uuid(body.beacon_id, "beacon_id");
  const mediaId = uuid(body.media_id, "media_id");
  await enforceRateLimit(`mediadel:${user.id}`, 60, 600, 60);

  await ownedBeacon(beaconId, user.id);

  const { data: row, error } = await admin
    .from("beacon_media")
    .select("id, storage_path, thumb_path, deleted_at")
    .eq("id", mediaId)
    .eq("beacon_id", beaconId)
    .maybeSingle();
  if (error) throw new HttpError(500, "internal_error");
  if (!row) throw new HttpError(404, "not_found");

  const paths = [row.storage_path, row.thumb_path].filter(Boolean) as string[];
  const { error: rmErr } = await admin.storage.from(BUCKET).remove(paths);
  if (rmErr) throw new HttpError(502, "storage_error");

  if (!row.deleted_at) {
    const { error: upErr } = await admin
      .from("beacon_media")
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", mediaId);
    if (upErr) throw new HttpError(500, "internal_error");
  }
  return json(req, { deleted: true });
}));
