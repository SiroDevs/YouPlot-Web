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

// Converts known account-service errors into the stable public API contract.
export function accountError(error: unknown): Response {
  if (error instanceof Error && "code" in error && "status" in error) {
    const value = error as { code?: unknown; status?: unknown };
    if (typeof value.code === "string" && typeof value.status === "number") {
      return authError(value.code, value.status);
    }
  }
  return authError("auth_unavailable", 502);
}

// Reads and verifies the bearer access token from one custom account request.
export async function requireAccountUserId(request: Request): Promise<string> {
  const header = request.headers.get("authorization") ?? "";
  const token = /^Bearer\s+(.+)$/i.exec(header)?.[1];
  if (!token) {
    const { AccountAuthError } = await import("@/auth/server/errors");
    throw new AccountAuthError("unauthorized", 401);
  }
  const { verifyAccessToken } = await import("@/auth/server/tokens");
  return verifyAccessToken(token);
}
