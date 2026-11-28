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

  // 1. Photos of every beacon this user owns (SQL cascade would leave the files behind).
  const { data: beacons, error } = await admin.from("beacons").select("id").eq("owner_id", user.id);
  if (error) throw new HttpError(500, "internal_error");
  try {
    for (const b of beacons ?? []) await removeFolder(b.id as string);
  } catch (e) {
    console.error("account-delete storage", e instanceof Error ? e.message : String(e));
    throw new HttpError(502, "storage_error");   // nothing destructive happened yet; safe to retry
  }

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
