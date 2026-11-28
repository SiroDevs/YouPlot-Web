const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const typescript = require("typescript");

// Loads one TypeScript DTO module without adding a test-time compiler dependency.
function loadBeaconSnapshotDto() {
  const sourcePath = path.join(__dirname, "../src/application/dtos/BeaconSnapshotDto.ts");
  const source = fs.readFileSync(sourcePath, "utf8");
  const compiled = typescript.transpileModule(source, {
    compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2022 }
  }).outputText;
  const dtoModule = { exports: {} };
  new Function("module", "exports", compiled)(dtoModule, dtoModule.exports);
  return dtoModule.exports;
}

const { parseBeaconSnapshot, parseRealtimeBeaconPoint } = loadBeaconSnapshotDto();
const slug = "a".repeat(22);
const timestamp = "2026-11-27T00:00:00.000Z";

// Keeps valid optional battery telemetry on snapshot points.
test("parses battery telemetry from a public snapshot", () => {
  const snapshot = {
    beacon: {
      slug, alias: "Walker", title: null, sport: null, status: "live", chat_mode: "off",
      gallery_enabled: true, route: null, stats: null, show_speed: false, last_seq: 1,
      last_point_at: timestamp, paused_at: null, started_at: timestamp, ended_at: null
    },
    points: [{ seq: 1, recorded_at: timestamp, lat: 0, lng: 0, accuracy: null,
      speed: null, bearing: null, altitude: null, battery: 12 }]
  };

  assert.equal(parseBeaconSnapshot(snapshot, slug)?.points[0].battery, 12);
});

// Keeps a disabled gallery hidden in the validated viewer state.
test("preserves a disabled gallery flag", () => {
  const snapshot = {
    beacon: {
      slug, alias: "Walker", title: null, sport: null, status: "live", chat_mode: "off",
      gallery_enabled: false, route: null, stats: null, show_speed: false, last_seq: 0,
      last_point_at: null, paused_at: null, started_at: timestamp, ended_at: null
    },
    points: []
  };

  assert.equal(parseBeaconSnapshot(snapshot, slug)?.beacon.gallery_enabled, false);
});

// Preserves and validates plan-day progress from viewer stats.
test("parses bounded multi-day plan progress", () => {
  const snapshot = {
    beacon: {
      slug, alias: "Walker", title: null, sport: null, status: "live", chat_mode: "off",
      gallery_enabled: true, route: null, stats: { plan_day: 2, plan_days: 4 }, show_speed: false,
      last_seq: 0, last_point_at: null, paused_at: null, started_at: timestamp, ended_at: null
    },
    points: []
  };

  assert.deepEqual(parseBeaconSnapshot(snapshot, slug)?.beacon.stats, { plan_day: 2, plan_days: 4 });
  assert.equal(parseBeaconSnapshot({
    ...snapshot,
    beacon: { ...snapshot.beacon, stats: { plan_day: 5, plan_days: 4 } }
  }, slug), null);
});

// Accepts optional battery telemetry from a short or full realtime field name.
test("parses optional battery telemetry from realtime points", () => {
  const point = { seq: 2, recorded_at: timestamp, lat: 0, lng: 0,
    accuracy: null, speed: null, bearing: null, altitude: null, bat: 9 };

  assert.equal(parseRealtimeBeaconPoint(point)?.battery, 9);
  assert.equal(parseRealtimeBeaconPoint({ ...point, bat: undefined })?.battery, null);
});

// Rejects battery percentages outside the documented device range.
test("rejects battery percentages outside the device range", () => {
  const point = { seq: 2, recorded_at: timestamp, lat: 0, lng: 0,
    accuracy: null, speed: null, bearing: null, altitude: null, battery: 101 };

  assert.equal(parseRealtimeBeaconPoint(point), null);
});
