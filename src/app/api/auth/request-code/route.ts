import { createSupabaseServerClient } from "@/infrastructure/supabase/server";
import { authError, readEmail, readJsonBody, requestCodeError } from "../authApi";

// Sends Supabase's six-digit email sign-in code through the public YouPlot API.
export async function POST(request: Request): Promise<Response> {
  const body = await readJsonBody(request);
  const email = readEmail(body?.email);
  if (!email) return authError("invalid_email", 400);

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: true },
  });
  return error ? requestCodeError(error) : Response.json({ retryAfterSeconds: 60 });
}
