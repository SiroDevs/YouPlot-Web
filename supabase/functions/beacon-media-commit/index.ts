// POST /functions/v1/beacon-media-commit
// Auth: owner. The client has ALREADY uploaded the image to Storage with its own JWT:
//     beacon-media/<beacon_id>/<media_id>.<jpg|png|webp>        (required)
//     beacon-media/<beacon_id>/<media_id>_t.jpg                  (optional thumbnail, set has_thumb=true)
// This function verifies the file, enforces the plan's photo cap, and inserts the gallery row.
// Body: { beacon_id, media_id, mime, width?, height?, lat?, lng?, caption?, taken_at?, has_thumb? }
import { admin, enforceRateLimit, ownedBeacon, planFor, requireUser } from "../_shared/clients.ts";
import { HttpError, handler, json, readJson } from "../_shared/http.ts";
import { bool, int, isLat, isLng, oneOf, text, uuid, bad } from "../_shared/validate.ts";
import { BUCKET } from "../_shared/storage.ts";

const MIMES = ["image/jpeg", "image/png", "image/webp"] as const;
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const MAX_BYTES = 8_000_000;

Deno.serve(handler(["POST"], async (req) => {
  const user = await requireUser(req);
  const body = await readJson(req);
  const beaconId = uuid(body.beacon_id, "beacon_id");
  const mediaId = uuid(body.media_id, "media_id");
  await enforceRateLimit(`media:${beaconId}`, 60, 600, 60);

  const beacon = await ownedBeacon(beaconId, user.id);
  if (new Date(beacon.expires_at).getTime() < Date.now()) throw new HttpError(410, "gone");

  const mime = oneOf(body.mime, "mime", MIMES)!;
  const width = int(body.width, "width", { min: 1, max: 20000, optional: true });
  const height = int(body.height, "height", { min: 1, max: 20000, optional: true });
  const caption = text(body.caption, "caption", { max: 200, optional: true });
  const hasThumb = bool(body.hasThumb ?? body.has_thumb, "has_thumb", { fallback: false });

  let lat: number | null = null;
  let lng: number | null = null;
  if (body.lat !== undefined && body.lat !== null) {
    if (!isLat(body.lat) || !isLng(body.lng)) throw bad("location");
    lat = body.lat;
    lng = body.lng as number;
  }

  let takenAt: string | null = null;
  if (body.taken_at !== undefined && body.taken_at !== null) {
    const t = typeof body.taken_at === "number" ? body.taken_at : Date.parse(String(body.taken_at));
    if (!Number.isFinite(t) || t > Date.now() + 5 * 60e3 || t < Date.now() - 366 * 24 * 3600e3) throw bad("taken_at");
    takenAt = new Date(t).toISOString();
  }

  // Idempotent: a retried commit returns the existing row.
  const { data: existing } = await admin.from("beacon_media").select("id").eq("id", mediaId).maybeSingle();
  if (existing) return json(req, { id: mediaId, existing: true });

  // Verify the uploaded object really exists and is what the client says it is.
  const fileName = `${mediaId}.${EXT[mime]}`;
  const path = `${beaconId}/${fileName}`;
  const { data: files, error: listErr } = await admin.storage.from(BUCKET).list(beaconId, { limit: 20, search: mediaId });
  if (listErr) throw new HttpError(502, "storage_error");
  // deno-lint-ignore no-explicit-any
  const obj = (files ?? []).find((f: any) => f.name === fileName);
  if (!obj) throw new HttpError(409, "upload_missing");

  const bytes = Number(obj.metadata?.size ?? 0);
  const realMime = String(obj.metadata?.mimetype ?? "");
  const discard = async () => {
    const paths = [path, `${beaconId}/${mediaId}_t.jpg`];
    await admin.storage.from(BUCKET).remove(paths);
  };

  if (!bytes || bytes > MAX_BYTES || realMime !== mime) {
    await discard();
    throw new HttpError(422, "invalid_file");
  }

  // Plan cap.
  const plan = await planFor(user.id);
  const { count, error: cntErr } = await admin
    .from("beacon_media")
    .select("id", { count: "exact", head: true })
    .eq("beacon_id", beaconId)
    .is("deleted_at", null);
  if (cntErr) throw new HttpError(500, "internal_error");
  if ((count ?? 0) >= plan.max_media_per_beacon) {
    await discard();
    throw new HttpError(403, "media_limit");
  }

  let thumbPath: string | null = null;
  if (hasThumb) {
    const thumbName = `${mediaId}_t.jpg`;
    const found = (files ?? []).some((f: { name: string }) => f.name === thumbName);
    if (found) {
      thumbPath = `${beaconId}/${thumbName}`;
    } else {
      const { data: tl } = await admin.storage.from(BUCKET).list(beaconId, { limit: 20, search: `${mediaId}_t` });
      if ((tl ?? []).some((f: { name: string }) => f.name === thumbName)) thumbPath = `${beaconId}/${thumbName}`;
    }
  }

  const { error } = await admin.from("beacon_media").insert({
    id: mediaId,
    beacon_id: beaconId,
    storage_path: path,
    thumb_path: thumbPath,
    mime,
    bytes,
    width: width ?? null,
    height: height ?? null,
    lat,
    lng,
    caption: caption ?? null,
    taken_at: takenAt,
  });
  if (error) {
    console.error("media insert", error.message);
    throw new HttpError(500, "internal_error");
  }

  return json(req, { id: mediaId, existing: false }, 201);
}));
