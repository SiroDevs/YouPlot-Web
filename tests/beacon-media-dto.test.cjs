const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const typescript = require("typescript");

// Loads the media DTO without adding a test-time compiler dependency.
function loadBeaconMediaDto() {
  const sourcePath = path.join(__dirname, "../src/application/dtos/BeaconMediaDto.ts");
  const source = fs.readFileSync(sourcePath, "utf8");
  const compiled = typescript.transpileModule(source, {
    compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2022 }
  }).outputText;
  const dtoModule = { exports: {} };
  new Function("module", "exports", compiled)(dtoModule, dtoModule.exports);
  return dtoModule.exports.parseSignedBeaconMedia;
}

const parseSignedBeaconMedia = loadBeaconMediaDto();
const createdAt = "2026-11-28T00:00:00.000Z";

// Matches the backend Pro plan's 200-item gallery cap.
test("accepts the full 200-item backend gallery page", () => {
  const media = Array.from({ length: 200 }, (_, index) => ({
    id: `00000000-0000-4000-8000-${index.toString(16).padStart(12, "0")}`,
    url: "https://storage.example/photo.jpg", width: 800, height: 600,
    lat: null, lng: null, caption: null, taken_at: null, created_at: createdAt
  }));

  assert.equal(parseSignedBeaconMedia(media)?.length, 200);
});

// Rejects responses above the storage/RPC gallery cap.
test("rejects gallery pages larger than the backend limit", () => {
  const media = Array.from({ length: 201 }, (_, index) => ({
    id: `00000000-0000-4000-8000-${index.toString(16).padStart(12, "0")}`,
    url: "https://storage.example/photo.jpg", width: 800, height: 600,
    lat: null, lng: null, caption: null, taken_at: null, created_at: createdAt
  }));

  assert.equal(parseSignedBeaconMedia(media), null);
});
