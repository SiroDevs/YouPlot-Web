import { NextResponse } from "next/server";
import { parseBeaconMediaRecords } from "@/application/dtos/BeaconMediaDto";
import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import { createSupabaseServerClient } from "@/infrastructure/supabase/server";

const MEDIA_BUCKET = "beacon-media";
const SIGNED_URL_SECONDS = 3600;

export const dynamic = "force-dynamic";
export const revalidate = 0;

// Loads safe gallery metadata and signs private images for one hour.
export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!/^[A-Za-z0-9_-]{22}$/.test(slug)) return mediaResponse({ error: "media_unavailable" }, 404);

  try {
    const viewer = await createSupabaseServerClient();
    const { data, error } = await viewer.rpc("get_media", { p_slug: slug });
    if (error) return mediaResponse({ error: "media_unavailable" }, 503);
    const records = parseBeaconMediaRecords(data ?? []);
    if (!records) return mediaResponse({ error: "media_unavailable" }, 503);
    if (records.length === 0) return mediaResponse({ media: [] }, 200);

    const admin = createSupabaseAdminClient();
    const media = await Promise.all(records.map(async ({ storage_path: path, ...record }) => {
      const { data: signed, error: signError } = await admin.storage.from(MEDIA_BUCKET)
        .createSignedUrl(path, SIGNED_URL_SECONDS);
      return signError || !signed ? null : { ...record, url: signed.signedUrl };
    }));
    return mediaResponse({ media: media.filter((item) => item !== null) }, 200);
  } catch {
    return mediaResponse({ error: "media_unavailable" }, 503);
  }
}

function mediaResponse(body: unknown, status: number) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store, max-age=0" }
  });
}
