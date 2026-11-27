const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const typescript = require("typescript");

// Loads the DTO module through the installed TypeScript compiler without another test dependency.
function loadBeaconDtos() {
  const sourcePath = path.join(__dirname, "../src/application/dtos/BeaconBroadcasterDto.ts");
  const source = fs.readFileSync(sourcePath, "utf8");
  const compiled = typescript.transpileModule(source, {
    compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2022 }
  }).outputText;
  const dtoModule = { exports: {} };
  new Function("module", "exports", compiled)(dtoModule, dtoModule.exports);
  return dtoModule.exports;
}

const { ownerQueueSlug, parseBeaconResetLink } = loadBeaconDtos();
const ownOrigin = "https://youplot.example";
const oldSlug = "a".repeat(22);
const newSlug = "b".repeat(22);

// Accepts the server's same-origin rotated share URL.
test("parses a valid rotated beacon link", () => {
  assert.deepEqual(parseBeaconResetLink({
    slug: newSlug,
    share_url: `${ownOrigin}/b/${newSlug}`
  }, ownOrigin), { slug: newSlug, shareUrl: `${ownOrigin}/b/${newSlug}` });
});

// Rejects capabilities that escape the expected origin or route.
test("rejects malformed or cross-origin rotated links", () => {
  assert.equal(parseBeaconResetLink({ slug: newSlug, share_url: `https://evil.example/b/${newSlug}` }, ownOrigin), null);
  assert.equal(parseBeaconResetLink({ slug: newSlug, share_url: `${ownOrigin}/b/${oldSlug}` }, ownOrigin), null);
  assert.equal(parseBeaconResetLink({ slug: newSlug, share_url: `${ownOrigin}/b/${newSlug}?token=x` }, ownOrigin), null);
  assert.equal(parseBeaconResetLink({ slug: "short", share_url: `${ownOrigin}/b/short` }, ownOrigin), null);
});

// Keeps queued points under their original key after the public slug changes.
test("preserves the offline queue key across link rotation", () => {
  assert.equal(ownerQueueSlug({ slug: newSlug, queueSlug: oldSlug }), oldSlug);
  assert.equal(ownerQueueSlug({ slug: newSlug }), newSlug);
});
