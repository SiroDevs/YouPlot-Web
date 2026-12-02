export const EMAIL_CODE_PATTERN = /^\d{6}$/;

// Parses one JSON object body without exposing transport details to route handlers.
export async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  const body: unknown = await request.json().catch(() => null);
  return body !== null && typeof body === "object" && !Array.isArray(body)
    ? body as Record<string, unknown>
    : null;
}

// Returns a normalized email only when it has a basic address shape.
export function readEmail(value: unknown): string | null {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

// Returns an opaque machine-readable API error for localized clients.
export function authError(code: string, status: number): Response {
  return Response.json({ code }, { status });
}

// Maps upstream Supabase errors to the stable public auth API contract.
export function requestCodeError(error: unknown): Response {
  return authError(statusOf(error) === 429 ? "rate_limited" : "auth_unavailable", statusOf(error));
}

// Maps verification errors without exposing token or account details.
export function verifyCodeError(error: unknown): Response {
  const status = statusOf(error);
  if (status === 429) return authError("rate_limited", status);
  if (INVALID_CODE_STATUSES.includes(status)) return authError("invalid_code", 401);
  return authError("auth_unavailable", status);
}

// Reads a safe gateway status from an unknown upstream error.
function statusOf(error: unknown): number {
  const status = typeof error === "object" && error !== null && "status" in error
    ? (error as { status?: unknown }).status
    : undefined;
  return typeof status === "number" && status >= 400 && status < 600 ? status : 502;
}

const INVALID_CODE_STATUSES = [400, 401, 403];
