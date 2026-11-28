const { createServer } = require("node:http");
const { spawn } = require("node:child_process");
const path = require("node:path");

const mockSupabase = createServer(async (request, response) => {
  const origin = request.headers.origin ?? "*";
  response.setHeader("Access-Control-Allow-Origin", origin);
  response.setHeader("Access-Control-Allow-Headers", request.headers["access-control-request-headers"] ?? "authorization, apikey, content-type, x-client-info");
  response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  response.setHeader("Access-Control-Allow-Credentials", "true");
  response.setHeader("Vary", "Origin");
  response.setHeader("Content-Type", "application/json");
  if (request.method === "OPTIONS") {
    response.writeHead(204);
    response.end();
    return;
  }
  if (request.url === "/auth/v1/signup") {
    response.writeHead(200);
    response.end(JSON.stringify({
      access_token: "fixture-access-token",
      token_type: "bearer",
      expires_in: 3600,
      refresh_token: "fixture-refresh-token",
      user: { id: "f31904e7-794b-4815-9519-4da667f8d800", aud: "authenticated", role: "authenticated" }
    }));
    return;
  }
  if (request.url?.startsWith("/rest/v1/rpc/")) {
    const body = await readJson(request);
    const procedure = request.url.split("/").at(-1);
    if (procedure === "get_beacon_snapshot") {
      response.writeHead(200);
      response.end(JSON.stringify(buildSnapshot(String(body.p_slug ?? ""))));
      return;
    }
    if (procedure === "get_beacon_live_state") {
      const snapshot = buildSnapshot(String(body.p_slug ?? ""));
      response.writeHead(200);
      response.end(JSON.stringify(snapshot ? {
        status: snapshot.beacon.status,
        chat_mode: snapshot.beacon.chat_mode,
        gallery_enabled: snapshot.beacon.gallery_enabled,
        last_point_at: snapshot.beacon.last_point_at,
        paused_at: snapshot.beacon.paused_at,
        ended_at: snapshot.beacon.ended_at,
        server_now: new Date().toISOString()
      } : null));
      return;
    }
    if (procedure === "get_points_since") {
      response.writeHead(200);
      response.end("[]");
      return;
    }
    if (procedure === "get_chat") {
      response.writeHead(200);
      response.end(JSON.stringify([{
        id: "150a5e19-2932-477d-980e-c48d6a613f06", sender_kind: "viewer", sender_name: "Test viewer",
        body: "<img src=x onerror=window.__xss=true>", created_at: new Date().toISOString()
      }]));
      return;
    }
  }
  response.writeHead(404);
  response.end(JSON.stringify({ message: "Fixture endpoint not found" }));
});

// Builds Next.js for production and starts it beside the mock API.
function start() {
  let appProcess;
  let stopped = false;
  const stop = () => {
    stopped = true;
    appProcess?.kill("SIGTERM");
    mockSupabase.close();
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  mockSupabase.listen(3101, "127.0.0.1", () => {
    const nextPath = path.join(process.cwd(), "node_modules/next/dist/bin/next");
    const environment = {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: "1",
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:3101",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "playwright-test-anon-key",
      NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3100",
      NEXT_PUBLIC_ABUSE_CONTACT: "support@example.test"
    };
    appProcess = spawn(process.execPath, [nextPath, "build"], { stdio: "inherit", env: environment });
    appProcess.on("exit", (code) => {
      if (stopped) return;
      if (code !== 0) {
        process.exitCode = code ?? 1;
        mockSupabase.close();
        return;
      }
      appProcess = spawn(process.execPath, [nextPath, "start", "--hostname", "127.0.0.1", "--port", "3100"], {
        stdio: "inherit", env: environment
      });
      appProcess.on("exit", (serverCode) => {
        if (!stopped) process.exitCode = serverCode ?? 1;
        mockSupabase.close();
      });
    });
  });
}

// Reads one bounded JSON request body for the mock RPC endpoints.
async function readJson(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return {}; }
}

// Returns one deterministic viewer snapshot for each lifecycle slug prefix.
function buildSnapshot(slug) {
  if (slug.startsWith("x")) return null;
  const now = new Date();
  const status = slug.startsWith("p") ? "paused" : slug.startsWith("e") ? "ended" : "live";
  const chatMode = slug.startsWith("c") ? "members" : "off";
  const galleryEnabled = slug.startsWith("g");
  const lastPointAt = slug.startsWith("s") ? new Date(now.getTime() - 3_900_000) : now;
  const pausedAt = status === "paused" ? now.toISOString() : null;
  const endedAt = status === "ended" ? now.toISOString() : null;
  const timestamp = lastPointAt.toISOString();
  return {
    beacon: {
      slug, alias: "Test broadcaster", title: "Plan test activity", sport: "hiking", status,
      chat_mode: chatMode, gallery_enabled: galleryEnabled, route: null,
      stats: { dist_km: 1.2, elapsed_s: 600, eta_ms: now.getTime() + 3_600_000,
        next_wp: "Camp", plan_day: 2, plan_days: 4 },
      show_speed: false, last_seq: 1, last_point_at: timestamp,
      paused_at: pausedAt, started_at: new Date(now.getTime() - 600_000).toISOString(), ended_at: endedAt
    },
    points: [{ seq: 1, recorded_at: timestamp, lat: -1.2864, lng: 36.8172,
      accuracy: 8, speed: null, bearing: null, altitude: null,
      battery: slug.startsWith("b") ? 12 : slug.startsWith("q") ? 15 : null }]
  };
}

start();
