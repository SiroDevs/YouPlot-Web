// CORS for browser callers (the Next.js app). Native Android requests send no Origin header,
// so CORS never applies to them.
// ALLOWED_ORIGINS: comma-separated list, e.g. "https://youplot.example,http://localhost:3000".
// If it is empty (local development), any origin is allowed.

const allowed = (Deno.env.get("ALLOWED_ORIGINS") ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

export function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  let allow = "*";
  if (allowed.length > 0) {
    allow = allowed.includes(origin) ? origin : allowed[0];
  }
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}
