const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const typescript = require("typescript");

// Loads the marker animation helper through the installed TypeScript compiler.
function loadMarkerAnimation() {
  const sourcePath = path.join(__dirname, "../src/components/beacon/map/BeaconMarkerAnimation.ts");
  const source = fs.readFileSync(sourcePath, "utf8");
  const compiled = typescript.transpileModule(source, {
    compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2022 }
  }).outputText;
  const animationModule = { exports: {} };
  new Function("module", "exports", compiled)(animationModule, animationModule.exports);
  return animationModule.exports.getBeaconMarkerAnimationMs;
}

const getBeaconMarkerAnimationMs = loadMarkerAnimation();
const pointAt = (recordedAt) => ({
  seq: 1, recorded_at: recordedAt, lat: 0, lng: 0, accuracy: null,
  speed: null, bearing: null, altitude: null, battery: null
});

// Animates across the observed sampling interval without stretching offline gaps.
test("matches point cadence and caps unusually long gaps", () => {
  const previousPoint = pointAt("2026-11-27T00:00:00.000Z");
  assert.equal(getBeaconMarkerAnimationMs(pointAt("2026-11-27T00:00:05.000Z"), previousPoint), 5000);
  assert.equal(getBeaconMarkerAnimationMs(pointAt("2026-11-27T00:00:15.000Z"), previousPoint), 15_000);
  assert.equal(getBeaconMarkerAnimationMs(pointAt("2026-11-27T00:00:30.000Z"), previousPoint), 30_000);
  assert.equal(getBeaconMarkerAnimationMs(pointAt("2026-11-27T01:00:00.000Z"), previousPoint), 30_000);
});

// Uses a short default when there is no usable previous timestamp.
test("falls back for missing or invalid point intervals", () => {
  assert.equal(getBeaconMarkerAnimationMs(pointAt("2026-11-27T00:00:00.000Z")), 5000);
  assert.equal(getBeaconMarkerAnimationMs(pointAt("invalid"), pointAt("invalid")), 5000);
});
