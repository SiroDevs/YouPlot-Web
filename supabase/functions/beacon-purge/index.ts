// POST /functions/v1/beacon-purge        Header: x-cron-secret: <CRON_SECRET>
// Run on a schedule (see snippets/schedule_purge.sql). Ends stale beacons, then deletes expired
// beacons together with their stored photos.
import { admin } from "../_shared/clients.ts";
import { HttpError, handler, json } from "../_shared/http.ts";
import { removeFolder } from "../_shared/storage.ts";

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(handler(["POST"], async (req) => {
  const secret = Deno.env.get("CRON_SECRET") ?? "";
  const given = req.headers.get("x-cron-secret") ?? "";
  if (!secret || !safeEqual(secret, given)) throw new HttpError(401, "unauthorized");

  const started = Date.now();

  const { data: ended, error: endErr } = await admin.rpc("end_stale_beacons");
  if (endErr) console.error("end_stale_beacons", endErr.message);

  const { data: ids, error: idsErr } = await admin.rpc("expired_beacon_ids", { p_limit: 50 });
  if (idsErr) throw new HttpError(500, "internal_error");

  let deleted = 0;
  const failed: string[] = [];
  for (const id of (ids ?? []) as string[]) {
    if (Date.now() - started > 45_000) break;     // stay inside the function time limit; next run continues
    try {
      await removeFolder(id);
      const { error } = await admin.from("beacons").delete().eq("id", id);
      if (error) throw new Error(error.message);
      deleted++;
    } catch (e) {
      failed.push(id);
      console.error("purge failed", id, e instanceof Error ? e.message : String(e));
    }
  }

  return json(req, { ended_stale: ended ?? 0, deleted, failed: failed.length });
}));
