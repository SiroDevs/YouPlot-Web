const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const typescript = require("typescript");

// Loads the gallery event reducer without adding a test-time compiler dependency.
function loadGalleryRealtime() {
  const sourcePath = path.join(__dirname, "../src/application/services/BeaconGalleryRealtime.ts");
  const source = fs.readFileSync(sourcePath, "utf8");
  const compiled = typescript.transpileModule(source, {
    compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2022 }
  }).outputText;
  const serviceModule = { exports: {} };
  new Function("module", "exports", compiled)(serviceModule, serviceModule.exports);
  return serviceModule.exports.removeDeletedBeaconMedia;
}

const removeDeletedBeaconMedia = loadGalleryRealtime();
const knownMedia = [
  { id: "150a5e19-2932-477d-980e-c48d6a613f06", caption: "Camp" },
  { id: "250a5e19-2932-477d-980e-c48d6a613f06", caption: "Trail" }
];

// Removes a valid media ID received through the media_deleted event.
test("removes the deleted photo from the current gallery", () => {
  const remainingMedia = removeDeletedBeaconMedia(knownMedia, { id: knownMedia[0].id });

  assert.deepEqual(remainingMedia, [knownMedia[1]]);
  assert.equal(knownMedia.length, 2);
});

// Ignores invalid payloads without changing the gallery reference.
test("ignores malformed deletion events", () => {
  assert.equal(removeDeletedBeaconMedia(knownMedia, { id: "bad-id" }), knownMedia);
  assert.equal(removeDeletedBeaconMedia(knownMedia, null), knownMedia);
});
