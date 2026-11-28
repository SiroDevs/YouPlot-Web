const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const typescript = require("typescript");

// Loads the retry service through the installed TypeScript compiler.
function loadDeliveryService() {
  const sourcePath = path.join(__dirname, "../src/application/services/BeaconChatDelivery.ts");
  const source = fs.readFileSync(sourcePath, "utf8");
  const compiled = typescript.transpileModule(source, {
    compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2022 }
  }).outputText;
  const deliveryModule = { exports: {} };
  new Function("module", "exports", compiled)(deliveryModule, deliveryModule.exports);
  return deliveryModule.exports;
}

const { deliverChatMessage } = loadDeliveryService();

// Retries transient failures three times and returns the successful result.
test("retries transient chat delivery up to three attempts", async () => {
  let attempts = 0;
  const result = await deliverChatMessage(async () => {
    attempts += 1;
    if (attempts < 3) throw new Error("temporary failure");
    return "saved";
  }, 0, () => true, () => true);

  assert.equal(result.state, "sent");
  assert.equal(result.attempts, 3);
  assert.equal(attempts, 3);
});

// Queues offline messages without consuming a send attempt.
test("queues chat while offline", async () => {
  let attempts = 0;
  const result = await deliverChatMessage(async () => {
    attempts += 1;
    return "saved";
  }, 0, () => false, () => true);

  assert.deepEqual(result, { state: "queued", attempts: 0 });
  assert.equal(attempts, 0);
});

// Preserves the total retry limit after an offline interruption.
test("resumes the remaining retry budget", async () => {
  let attempts = 0;
  const result = await deliverChatMessage(async () => {
    attempts += 1;
    throw new Error("temporary failure");
  }, 2, () => true, () => true);

  assert.equal(result.state, "failed");
  assert.equal(result.attempts, 3);
  assert.equal(attempts, 1);
});
