import { corsHeaders } from "./cors.ts";

export class HttpError extends Error {
  status: number;
  code: string;
  headers?: Record<string, string>;
  constructor(status: number, code: string, headers?: Record<string, string>) {
    super(code);
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

export function json(req: Request, body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders(req), ...extra },
  });
}

// Wraps a handler: CORS preflight, method check, uniform JSON errors, no stack traces to clients.
export function handler(
  methods: string[],
  fn: (req: Request) => Promise<Response>,
): (req: Request) => Promise<Response> {
  return async (req) => {
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(req) });
    }
    if (!methods.includes(req.method)) {
      return json(req, { error: "method_not_allowed" }, 405);
    }
    try {
      return await fn(req);
    } catch (e) {
      if (e instanceof HttpError) {
        return json(req, { error: e.code }, e.status, e.headers ?? {});
      }
      console.error("unhandled", e instanceof Error ? e.message : String(e));
      return json(req, { error: "internal_error" }, 500);
    }
  };
}

// Reads a JSON object body with a hard size cap (default 64 KB).
export async function readJson(req: Request, maxBytes = 65536): Promise<Record<string, unknown>> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > maxBytes) throw new HttpError(413, "payload_too_large");
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, "payload_too_large");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new HttpError(400, "invalid_json");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new HttpError(400, "invalid_json");
  }
  return parsed as Record<string, unknown>;
}

export function clientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  return req.headers.get("cf-connecting-ip") ?? "unknown";
}
