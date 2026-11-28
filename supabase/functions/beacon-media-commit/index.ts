// POST /functions/v1/beacon-media-commit
// Auth: owner. The client has ALREADY uploaded the image to Storage with its own JWT:
//     beacon-media/<beacon_id>/<media_id>.<jpg|png|webp>        (required)
//     beacon-media/<beacon_id>/<media_id>_t.jpg                  (optional thumbnail, set has_thumb=true)
// This function verifies the file and atomically enforces the plan's photo cap and inserts metadata.
// Body: { beacon_id, media_id, mime, width?, height?, lat?, lng?, caption?, taken_at?, has_thumb? }
import { admin, enforceRateLimit, ownedBeacon, requireUser } from "../_shared/clients.ts";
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
    const timestamp = typeof body.taken_at === "number" ? body.taken_at : Date.parse(String(body.taken_at));
    if (!Number.isFinite(timestamp) || timestamp > Date.now() + 5 * 60e3 || timestamp < Date.now() - 366 * 24 * 3600e3) {
      throw bad("taken_at");
    }
    takenAt = new Date(timestamp).toISOString();
  }

  const { data: existing, error: existingError } = await admin
    .from("beacon_media").select("id, beacon_id").eq("id", mediaId).maybeSingle();
  if (existingError) throw new HttpError(500, "internal_error");
  if (existing) {
    if (existing.beacon_id !== beaconId) throw new HttpError(409, "media_id_conflict");
    return json(req, { id: mediaId, existing: true });
  }

  const fileName = `${mediaId}.${EXT[mime]}`;
  const path = `${beaconId}/${fileName}`;
  const { data: files, error: listError } = await admin.storage.from(BUCKET)
    .list(beaconId, { limit: 20, search: mediaId });
  if (listError) throw new HttpError(502, "storage_error");
  // deno-lint-ignore no-explicit-any
  const object = (files ?? []).find((file: any) => file.name === fileName);
  if (!object) throw new HttpError(409, "upload_missing");

  const bytes = Number(object.metadata?.size ?? 0);
  const realMime = String(object.metadata?.mimetype ?? "");
  const discard = async () => {
    await admin.storage.from(BUCKET).remove([path, `${beaconId}/${mediaId}_t.jpg`]);
  };
  if (!bytes || bytes > MAX_BYTES || realMime !== mime) {
    await discard();
    throw new HttpError(422, "invalid_file");
  }

  const thumbPath = hasThumb
    ? await findThumbnail(beaconId, mediaId, files ?? [])
    : null;
  const { data, error } = await admin.rpc("commit_beacon_media", {
    p_owner_id: user.id,
    p_beacon_id: beaconId,
    p_media_id: mediaId,
    p_storage_path: path,
    p_thumb_path: thumbPath,
    p_mime: mime,
    p_bytes: bytes,
    p_width: width ?? null,
    p_height: height ?? null,
    p_lat: lat,
    p_lng: lng,
    p_caption: caption ?? null,
    p_taken_at: takenAt,
  });
  if (error) return handleCommitError(error, discard);
  return json(req, data, data.existing ? 200 : 201);
}));

// Finds the optional thumbnail object and returns its private Storage path.
async function findThumbnail(
  beaconId: string,
  mediaId: string,
  files: Array<{ name: string }>,
): Promise<string | null> {
  const thumbName = `${mediaId}_t.jpg`;
  let found = files.some((file) => file.name === thumbName);
  if (!found) {
    const { data, error } = await admin.storage.from(BUCKET)
      .list(beaconId, { limit: 20, search: `${mediaId}_t` });
    if (error) throw new HttpError(502, "storage_error");
    found = (data ?? []).some((file: { name: string }) => file.name === thumbName);
  }
  if (!found) return null;
  return `${beaconId}/${thumbName}`;
}

// Maps deterministic database rejections and removes uncommitted uploads.
async function handleCommitError(
  error: { code?: string; message?: string },
  discard: () => Promise<void>,
): Promise<Response> {
  const code = error.code ?? "";
  const message = error.message ?? "";
  if (code === "PT403" && message === "media_limit") {
    await discard();
    throw new HttpError(403, "media_limit");
  }
  if (code === "PT409" && message === "media_id_conflict") {
    await discard();
    throw new HttpError(409, "media_id_conflict");
  }
  if (code === "PT404" && message === "not_found") {
    await discard();
    throw new HttpError(404, "not_found");
  }
  if (code === "PT410" && message === "gone") {
    await discard();
    throw new HttpError(410, "gone");
  }
  console.error("media commit", code, message);
  throw new HttpError(500, "internal_error");
}
