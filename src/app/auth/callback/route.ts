import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/infrastructure/supabase/server";

// Exchanges the Google OAuth code and returns to a safe same-origin path.
export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get("code");
  const requestedNext = requestUrl.searchParams.get("next") ?? "/go";
  const next = requestedNext.startsWith("/") && !requestedNext.startsWith("//") &&
    !requestedNext.startsWith("/\\") && !requestedNext.includes("\\") ? requestedNext : "/go";
  if (code) {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      const destination = new URL(next, requestUrl.origin);
      destination.searchParams.set("authError", "1");
      return NextResponse.redirect(destination);
    }
  }
  return NextResponse.redirect(new URL(next, requestUrl.origin));
}
