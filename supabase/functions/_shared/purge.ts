import { createAdminClient } from "./admin.ts";

const MEDIA_BUCKET = "beacon-media";
const STORAGE_BATCH_SIZE = 100;

// Removes beacon media through Storage before cascading database rows.
export async function purgeBeacon(beaconId: string): Promise<void> {
  const admin = createAdminClient();
  const { data: media, error: mediaError } = await admin
    .from("beacon_media")
    .select("storage_path,thumb_path")
    .eq("beacon_id", beaconId);
  if (mediaError) throw new Error("media_lookup_failed");
  const { data: reservations, error: reservationError } = await admin
    .from("beacon_media_reservations")
    .select("storage_path")
    .eq("beacon_id", beaconId);
  if (reservationError) throw new Error("media_reservation_lookup_failed");

  const paths = Array.from(new Set((media ?? []).flatMap((item) =>
    [item.storage_path, item.thumb_path].filter((path): path is string => Boolean(path))
  ).concat((reservations ?? []).map((item) => item.storage_path))));
  for (let offset = 0; offset < paths.length; offset += STORAGE_BATCH_SIZE) {
    const batch = paths.slice(offset, offset + STORAGE_BATCH_SIZE);
    const { error } = await admin.storage.from(MEDIA_BUCKET).remove(batch);
    if (error) throw new Error("media_storage_delete_failed");
  }

  const { error: deleteError } = await admin.from("beacons").delete().eq("id", beaconId);
  if (deleteError) throw new Error("beacon_delete_failed");
}

// Removes expired signed uploads before dropping their reservation rows.
export async function cleanupExpiredMediaReservations(): Promise<number> {
  const admin = createAdminClient();
  const { data: reservations, error: lookupError } = await admin
    .from("beacon_media_reservations")
    .select("media_id,storage_path")
    .lte("expires_at", new Date().toISOString())
    .limit(STORAGE_BATCH_SIZE);
  if (lookupError) throw new Error("media_reservation_lookup_failed");
  if (!reservations?.length) return 0;

  const { error: storageError } = await admin.storage.from(MEDIA_BUCKET)
    .remove(reservations.map((item) => item.storage_path));
  if (storageError) throw new Error("media_reservation_storage_delete_failed");
  const { error: deleteError } = await admin.from("beacon_media_reservations")
    .delete().in("media_id", reservations.map((item) => item.media_id));
  if (deleteError) throw new Error("media_reservation_delete_failed");
  return reservations.length;
}
