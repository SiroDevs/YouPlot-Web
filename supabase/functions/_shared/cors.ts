const localOrigin = "http://localhost:3000";

export function corsHeaders(origin: string | null): Record<string, string> {
  const configuredOrigin = Deno.env.get("WEB_APP_ORIGIN");
  const allowedOrigins = new Set([configuredOrigin, localOrigin].filter(Boolean));
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin"
  };

  if (!origin) {
    headers["Access-Control-Allow-Origin"] = "*";
  } else if (allowedOrigins.has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }

  return headers;
}

export function jsonResponse(
  body: unknown,
  status: number,
  headers: Record<string, string>
): Response {
  return Response.json(body, { status, headers });
}
