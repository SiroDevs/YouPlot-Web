// POST /functions/v1/account-delete        Body: { confirm: "DELETE" }
// Auth: the user being deleted. Required for Google Play (account creation => in-app deletion) and
// for privacy law compliance. Removes: the user's beacons (cascade: points, chat, gallery rows),
// their stored photos, their chat messages elsewhere (anonymised), profile, entitlements, and finally
// the auth user.
import { admin, enforceRateLimit, requireUser } from "../_shared/clients.ts";
import { HttpError, handler, json, readJson } from "../_shared/http.ts";
import { removeFolder } from "../_shared/storage.ts";

Deno.serve(handler(["POST"], async (req) => {
  const user = await requireUser(req, { allowAnonymous: true });
  await enforceRateLimit(`acctdel:${user.id}`, 3, 3600, 600);

  const body = await readJson(req, 1024);
  if (body.confirm !== "DELETE") throw new HttpError(400, "confirmation_required");

  // 1. Block new uploads and wait for in-flight Storage inserts before removing media.
  const { error: profileError } = await admin.from("profiles")
    .update({ deletion_requested_at: new Date().toISOString() }).eq("id", user.id);
  if (profileError) throw new HttpError(500, "internal_error");
  const { error: closeError } = await admin.rpc("close_beacon_media_uploads", {
    p_owner_id: user.id,
    p_beacon_id: null,
  });
  if (closeError) throw new HttpError(500, "internal_error");
  await removeOwnedBeaconMedia(user.id);

  // 2. Anonymise chat messages this user wrote on other people's beacons.
  const { error: anonErr } = await admin.rpc("anonymize_user_messages", { p_user: user.id });
  if (anonErr) throw new HttpError(500, "internal_error");

  // 3. Delete the auth user. Foreign keys cascade to profile, entitlements, beacons and everything under them.
  const { error: delErr } = await admin.auth.admin.deleteUser(user.id);
  if (delErr) {
    console.error("deleteUser", delErr.message);
    throw new HttpError(500, "internal_error");
  }

  return json(req, { deleted: true });
}));


// Deletes owner media in stable pages so PostgREST row limits cannot skip old beacons.
async function removeOwnedBeaconMedia(ownerId: string): Promise<void> {
  let afterId: string | null = null;
  while (true) {
    let query = admin.from("beacons").select("id").eq("owner_id", ownerId);
    if (afterId) query = query.gt("id", afterId);
    const { data, error } = await query.order("id", { ascending: true }).limit(BEACON_PAGE_SIZE);
    if (error) throw new HttpError(500, "internal_error");

    const beacons = data ?? [];
    if (beacons.length === 0) return;
    const lastId = beacons[beacons.length - 1].id as string;
    try {
      for (const beacon of beacons) await removeFolder(beacon.id as string);
    } catch (error) {
      console.error("account-delete storage", error instanceof Error ? error.message : String(error));
      throw new HttpError(502, "storage_error");
    }
    if (beacons.length < BEACON_PAGE_SIZE) return;
    afterId = lastId;
  }
}

const BEACON_PAGE_SIZE = 250;
