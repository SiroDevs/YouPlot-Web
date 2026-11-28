const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const typescript = require("typescript");

// Loads the freshness helper through the installed TypeScript compiler.
function loadBeaconFreshness() {
  const sourcePath = path.join(__dirname, "../src/components/beacon/map/BeaconFreshness.ts");
  const source = fs.readFileSync(sourcePath, "utf8");
  const compiled = typescript.transpileModule(source, {
    compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2022 }
  }).outputText;
  const freshnessModule = { exports: {} };
  new Function("module", "exports", compiled)(freshnessModule, freshnessModule.exports);
  return freshnessModule.exports.getBeaconStaleWindowMs;
}

const getBeaconStaleWindowMs = loadBeaconFreshness();
const point = (speed, battery, recordedAt = "2026-11-27T00:00:00.000Z") => ({
  seq: 1, recorded_at: recordedAt, lat: 0, lng: 0, accuracy: null,
  speed, bearing: null, altitude: null, battery
});

// Uses Android's movement and battery upload cadence for the stale threshold.
test("matches moving, walking, stationary and low-battery cadences", () => {
  assert.equal(getBeaconStaleWindowMs(point(1, 80), undefined, 0), 45_000);
  assert.equal(getBeaconStaleWindowMs(point(0.5, 80), undefined, 0), 45_000);
  assert.equal(getBeaconStaleWindowMs(point(0, 80), undefined, 0), 90_000);
  assert.equal(getBeaconStaleWindowMs(point(1, 14), undefined, 0), 90_000);
});

// Infers the cadence from point timestamps when speed is hidden.
test("uses sampled point intervals when speed telemetry is hidden", () => {
  const previousPoint = point(null, 80, "2026-11-27T00:00:00.000Z");
  assert.equal(getBeaconStaleWindowMs(point(null, 80, "2026-11-27T00:00:10.000Z"), previousPoint, 0), 45_000);
  assert.equal(getBeaconStaleWindowMs(point(null, 80, "2026-11-27T00:00:30.000Z"), previousPoint, 0), 90_000);
});

// Allows for the device-side privacy delay before marking a beacon stale.
test("adds the configured privacy delay to the stale threshold", () => {
  assert.equal(getBeaconStaleWindowMs(point(1, 80), undefined, 60), 105_000);
  assert.equal(getBeaconStaleWindowMs(point(0, 80), undefined, 7200), 3_690_000);
});
