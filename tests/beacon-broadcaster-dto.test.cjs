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

const { ownerQueueSlug, parseBeaconOwnerCredentials } = loadBeaconDtos();
const ownOrigin = "https://youplot.example";
const newSlug = "b".repeat(22);
const beaconId = "11111111-1111-4111-8111-111111111111";
const clientRef = "web:22222222-2222-4222-8222-222222222222";

// Accepts the server's same-origin Revision 2 create response.
test("parses valid owner beacon credentials", () => {
  assert.deepEqual(parseBeaconOwnerCredentials({
    beacon_id: beaconId,
    slug: newSlug,
    share_url: `${ownOrigin}/b/${newSlug}`,
    expires_at: "2026-12-01T12:00:00.000Z"
  }, ownOrigin, clientRef), {
    beaconId,
    clientRef,
    slug: newSlug,
    shareUrl: `${ownOrigin}/b/${newSlug}`,
    expiresAt: "2026-12-01T12:00:00.000Z",
    nextSequence: 1
  });
});

// Rejects malformed credentials and URLs that escape the expected origin or route.
test("rejects malformed or cross-origin beacon credentials", () => {
  assert.equal(parseBeaconOwnerCredentials({ beacon_id: beaconId, slug: newSlug,
    share_url: `https://evil.example/b/${newSlug}`, expires_at: "2026-12-01T12:00:00.000Z" }, ownOrigin, clientRef), null);
  assert.equal(parseBeaconOwnerCredentials({ beacon_id: beaconId, slug: newSlug,
    share_url: `${ownOrigin}/b/${newSlug}?token=x`, expires_at: "2026-12-01T12:00:00.000Z" }, ownOrigin, clientRef), null);
  assert.equal(parseBeaconOwnerCredentials({ beacon_id: "not-a-uuid", slug: newSlug,
    share_url: `${ownOrigin}/b/${newSlug}`, expires_at: "2026-12-01T12:00:00.000Z" }, ownOrigin, clientRef), null);
  assert.equal(parseBeaconOwnerCredentials({ beacon_id: beaconId, slug: "short",
    share_url: `${ownOrigin}/b/short`, expires_at: "invalid" }, ownOrigin, clientRef), null);
});

// Keeps queued points under the same beacon ID when its public slug changes.
test("preserves the offline queue key across link rotation", () => {
  const credentials = {
    beaconId,
    clientRef,
    slug: newSlug,
    shareUrl: `${ownOrigin}/b/${newSlug}`,
    expiresAt: "2026-12-01T12:00:00.000Z",
    nextSequence: 12
  };
  assert.equal(ownerQueueSlug(credentials), beaconId);
  assert.equal(ownerQueueSlug({ ...credentials, slug: "c".repeat(22) }), beaconId);
});
