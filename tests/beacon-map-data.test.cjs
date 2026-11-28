const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const typescript = require("typescript");

// Loads the map-data module with the English ETA label required by waypoint formatting.
function loadBeaconMapData() {
  const sourcePath = path.join(__dirname, "../src/components/beacon/map/BeaconMapData.ts");
  const source = fs.readFileSync(sourcePath, "utf8");
  const compiled = typescript.transpileModule(source, {
    compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2022 }
  }).outputText;
  const mapDataModule = { exports: {} };
  const loadDependency = (name) => name === "@/lib/i18n/messages"
    ? { messages: { en: { locale: "en", viewer: { etaShort: "ETA" } } } }
    : require(name);
  new Function("module", "exports", "require", compiled)(mapDataModule, mapDataModule.exports, loadDependency);
  return mapDataModule.exports.buildActualTrail;
}

const buildActualTrail = loadBeaconMapData();
const points = Array.from({ length: 2001 }, (_, index) => ({
  seq: index + 1, recorded_at: "2026-11-27T00:00:00.000Z", lat: 0, lng: index * 0.00001,
  accuracy: null, speed: null, bearing: null, altitude: null, battery: null
}));

// Keeps simplified lines bounded while exposing more detail at higher zoom levels.
test("adjusts the simplified trail detail to map zoom", () => {
  const coarse = buildActualTrail(points, 2).features[0].geometry.coordinates;
  const detailed = buildActualTrail(points, 18).features[0].geometry.coordinates;

  assert.ok(coarse.length <= 2000);
  assert.ok(detailed.length <= 2000);
  assert.ok(detailed.length > coarse.length);
  assert.deepEqual(coarse[0], [0, 0]);
  assert.deepEqual(coarse.at(-1), [0.02, 0]);
});
