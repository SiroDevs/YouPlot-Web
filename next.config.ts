import type { NextConfig } from "next";

// Extracts an origin for use in the viewer Content Security Policy.
function getOrigin(value: string): string | null {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

const supabaseOrigin = process.env.NEXT_PUBLIC_SUPABASE_URL
  ? getOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL) : null;
const supabaseSocketOrigin = supabaseOrigin?.replace(/^https:/, "wss:").replace(/^http:/, "ws:");
const mapOrigins = [process.env.NEXT_PUBLIC_MAP_STYLE_URL, ...(process.env.NEXT_PUBLIC_MAP_ALLOWED_ORIGINS ?? "").split(",")]
  .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
  .map((value) => value.trim())
  .map(getOrigin)
  .filter((origin): origin is string => Boolean(origin));
const allowedOrigins = [...new Set(mapOrigins)];
const connectOrigins = [...new Set([supabaseOrigin, supabaseSocketOrigin, ...allowedOrigins].filter(Boolean))];
const imageOrigins = [...new Set([supabaseOrigin, ...allowedOrigins].filter(Boolean))];
const viewerCsp = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${imageOrigins.join(" ")}`,
  `font-src 'self' data: ${allowedOrigins.join(" ")}`,
  `connect-src 'self' ${connectOrigins.join(" ")}`,
  "worker-src 'self' blob:"
].join("; ");

const nextConfig: NextConfig = {
  async headers() {
    return [
      {
        source: "/b/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Permissions-Policy", value: "geolocation=(), camera=(), microphone=()" },
          { key: "Content-Security-Policy", value: viewerCsp }
        ]
      },
      {
        source: "/go",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "no-store, max-age=0" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Permissions-Policy", value: "geolocation=(self), camera=(), microphone=()" },
          { key: "Content-Security-Policy", value: viewerCsp }
        ]
      }
    ];
  }
};

export default nextConfig;
