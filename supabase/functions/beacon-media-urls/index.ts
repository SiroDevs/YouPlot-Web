// POST /functions/v1/beacon-media-urls     Body: { slug }
// Auth: optional. Anonymous viewers and signed-in users both work; the RPC applies the same
// "can this caller view this beacon?" rule as everything else. Returns signed URLs (1 hour).
import { admin, callerClient, enforceRateLimit } from "../_shared/clients.ts";
import { HttpError, clientIp, handler, json, readJson } from "../_shared/http.ts";
import { text } from "../_shared/validate.ts";
import { BUCKET } from "../_shared/storage.ts";

const EXPIRES_IN = 3600;

type Row = {
  id: string; storage_path: string; thumb_path: string | null;
  width: number | null; height: number | null; caption: string | null;
  lat: number | null; lng: number | null; taken_at: string | null; created_at: string;
};

Deno.serve(handler(["POST"], async (req) => {
  await enforceRateLimit(`murls:${clientIp(req)}`, 120, 60, 30);

  const body = await readJson(req, 4096);
  const slug = text(body.slug, "slug", { min: 8, max: 64 })!;

  const { data, error } = await callerClient(req).rpc("get_media_paths", { p_slug: slug });
  if (error) throw new HttpError(500, "internal_error");
  const rows = (data ?? []) as Row[];
  if (rows.length === 0) return json(req, { items: [] });

  const paths = rows.flatMap((r) => [r.storage_path, r.thumb_path].filter(Boolean) as string[]);
  const { data: signed, error: signErr } = await admin.storage.from(BUCKET).createSignedUrls(paths, EXPIRES_IN);
  if (signErr) throw new HttpError(502, "storage_error");

  const urlByPath = new Map<string, string>();
  // deno-lint-ignore no-explicit-any
  for (const s of (signed ?? []) as any[]) {
    if (s.signedUrl && s.path) urlByPath.set(s.path, s.signedUrl);
  }

  const items = rows.map((r) => ({
    id: r.id,
    url: urlByPath.get(r.storage_path) ?? null,
    thumb_url: r.thumb_path ? urlByPath.get(r.thumb_path) ?? null : null,
    width: r.width,
    height: r.height,
    caption: r.caption,
    lat: r.lat,
    lng: r.lng,
    taken_at: r.taken_at,
    created_at: r.created_at,
  })).filter((i) => i.url);

  return json(req, { items, expires_in: EXPIRES_IN }, 200, { "Cache-Control": "private, max-age=300" });
}));
