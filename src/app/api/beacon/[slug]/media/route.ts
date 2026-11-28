import { NextResponse } from "next/server";
import { parseSignedBeaconMedia } from "@/application/dtos/BeaconMediaDto";
import { createSupabaseServerClient } from "@/infrastructure/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

// Loads short-lived signed media URLs through the Revision 2 Edge Function.
export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!/^[A-Za-z0-9_-]{22}$/.test(slug)) return mediaResponse({ error: "media_unavailable" }, 404);

  try {
    const viewer = await createSupabaseServerClient();
    const { data, error } = await viewer.functions.invoke("beacon-media-urls", { body: { slug } });
    if (error || !isRecord(data)) return mediaResponse({ error: "media_unavailable" }, 503);
    const media = parseSignedBeaconMedia(data.items ?? []);
    if (!media) return mediaResponse({ error: "media_unavailable" }, 503);
    return mediaResponse({ media }, 200);
  } catch {
    return mediaResponse({ error: "media_unavailable" }, 503);
  }
}

function mediaResponse(body: unknown, status: number) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store, max-age=0" } });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
