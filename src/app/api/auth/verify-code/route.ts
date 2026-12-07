import { verifySignInCode } from "@/auth/server/accounts";
import { EMAIL_CODE_PATTERN, accountError, authError, readEmail, readJsonBody } from "../authApi";

// Exchanges one valid email code for a YouPlot account session.
export async function POST(request: Request): Promise<Response> {
  const body = await readJsonBody(request);
  const email = readEmail(body?.email);
  const code = typeof body?.code === "string" ? body.code.trim() : "";
  if (!email) return authError("invalid_email", 400);
  if (!EMAIL_CODE_PATTERN.test(code)) return authError("invalid_code", 401);

  try {
    return Response.json(await verifySignInCode(email, code));
  } catch (error) {
    return accountError(error);
  }
}
