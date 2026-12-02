import { createSupabaseServerClient } from "@/infrastructure/supabase/server";
import { EMAIL_CODE_PATTERN, authError, readEmail, readJsonBody, verifyCodeError } from "../authApi";

// Exchanges one valid email code for the Supabase session used by both YouPlot clients.
export async function POST(request: Request): Promise<Response> {
  const body = await readJsonBody(request);
  const email = readEmail(body?.email);
  const code = typeof body?.code === "string" ? body.code.trim() : "";
  if (!email) return authError("invalid_email", 400);
  if (!EMAIL_CODE_PATTERN.test(code)) return authError("invalid_code", 401);

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.verifyOtp({ email, token: code, type: "email" });
  if (error) return verifyCodeError(error);
  if (!data.session) return authError("auth_unavailable", 502);
  return Response.json(data.session);
}
