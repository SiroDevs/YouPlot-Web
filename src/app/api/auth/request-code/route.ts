import { requestSignInCode } from "@/auth/server/accounts";
import { accountError, authError, readEmail, readJsonBody } from "../authApi";

// Sends a Gmail-delivered six-digit code through the public YouPlot API.
export async function POST(request: Request): Promise<Response> {
  const body = await readJsonBody(request);
  const email = readEmail(body?.email);
  if (!email) return authError("invalid_email", 400);

  try {
    await requestSignInCode(email);
    return Response.json({ retryAfterSeconds: 60 });
  } catch (error) {
    return accountError(error);
  }
}
