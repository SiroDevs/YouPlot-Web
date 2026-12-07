import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

if (process.env.SUPABASE_STAGING !== "true") throw new Error("Set SUPABASE_STAGING=true to run this staging-only probe.");
const supabaseUrl = requiredEnv("NEXT_PUBLIC_SUPABASE_URL");
const anonKey = requiredEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
const ownerToken = requiredEnv("SUPABASE_OWNER_ACCESS_TOKEN");
const owner = createClient(supabaseUrl, anonKey, { accessToken: async () => ownerToken });
let beaconId;

// Checks point idempotency and validation against a disposable staging beacon.
async function runProbe() {
  try {
    const beacon = await createProbeBeacon();
    beaconId = beacon.id;
    const lastSequence = await readLastSequence(beacon.id);
    const point = { seq: lastSequence + 1, t: Date.now(), lat: -1.2864, lng: 36.8172, acc: 8 };
    const firstUpload = await uploadPoints(beacon.id, [point]);
    const duplicateUpload = await uploadPoints(beacon.id, [point]);
    const storedRows = await readRowsAfter(beacon.slug, lastSequence);
    const malformedUpload = await uploadPoints(beacon.id, [
      { ...point, seq: point.seq + 1, lat: 95 },
      { ...point, seq: point.seq + 2, t: Date.now() + 6 * 60_000 },
    ]);
    const oversizedStatus = await checkOversizedBatch(beacon.id, point);
    const report = {
      firstAccepted: firstUpload.accepted,
      duplicateAccepted: duplicateUpload.accepted,
      storedCopyCount: storedRows.filter((stored) => stored.seq === point.seq).length,
      malformedAccepted: malformedUpload.accepted,
      malformedDropped: malformedUpload.dropped,
      oversizedBatchStatus: oversizedStatus,
    };
    console.log(JSON.stringify(report, null, 2));
    if (report.firstAccepted !== 1 || report.duplicateAccepted !== 0 || report.storedCopyCount !== 1 ||
      report.malformedAccepted !== 0 || report.malformedDropped !== 2 || report.oversizedBatchStatus !== 413) {
      process.exitCode = 1;
    }
  } finally {
    await deleteProbeBeacon();
  }
}

// Creates a temporary beacon using the signed-in staging owner.
async function createProbeBeacon() {
  const { data, error } = await owner.functions.invoke("beacon-create", {
    body: {
      client_ref: `contract-probe:${randomUUID()}`,
      alias: "Backend contract probe",
      title: "Temporary staging validation",
      sport: "RUNNING",
      chat_mode: "off",
      show_speed: false,
      expires_in_hours: 1,
    },
  });
  if (typeof data?.beacon_id === "string") beaconId = data.beacon_id;
  if (error || typeof data?.beacon_id !== "string" || typeof data?.slug !== "string") {
    throw new Error("Beacon creation failed. Check staging access and the test owner's plan capacity.");
  }
  return { id: data.beacon_id, slug: data.slug };
}

// Reads the sequence through the owner-authorized API.
async function readLastSequence(id) {
  const { data, error } = await owner.functions.invoke("beacon-state", { body: { beacon_id: id } });
  const sequence = Number(data?.last_seq);
  if (error || !Number.isSafeInteger(sequence) || sequence < 0) throw new Error("Could not read the test beacon sequence.");
  return sequence;
}

// Uploads points and validates the ingestion summary.
async function uploadPoints(id, points) {
  const { data, error } = await owner.functions.invoke("beacon-points", { body: { beacon_id: id, points } });
  if (error || !Number.isInteger(data?.accepted) || !Number.isInteger(data?.dropped)) {
    throw new Error("Point upload returned an invalid staging response.");
  }
  return { accepted: data.accepted, dropped: data.dropped };
}

// Confirms the viewer backfill contains exactly one copy of the accepted sequence.
async function readRowsAfter(slug, sequence) {
  const { data, error } = await owner.rpc("get_points_since", { p_slug: slug, p_seq: sequence, p_limit: 100 });
  if (error || !Array.isArray(data)) throw new Error("Could not verify the stored test point.");
  return data;
}

// Confirms the Edge Function rejects batches above its documented limit.
async function checkOversizedBatch(id, point) {
  const points = Array.from({ length: 101 }, (_, index) => ({ ...point, seq: point.seq + 3 + index }));
  const { error } = await owner.functions.invoke("beacon-points", { body: { beacon_id: id, points } });
  return error?.context instanceof Response ? error.context.status : null;
}

// Deletes the temporary beacon and all test points.
async function deleteProbeBeacon() {
  if (!beaconId) return;
  try {
    const { error } = await owner.functions.invoke("beacon-end", {
      body: { beacon_id: beaconId, retain_hours: 0 },
    });
    if (error) throw error;
  } catch {
    console.error(`Cleanup failed for temporary beacon ${beaconId}; delete it from staging.`);
    process.exitCode = 1;
  }
}

// Reads a required environment value without printing its contents.
function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} before running this staging probe.`);
  return value;
}

runProbe().catch((error) => {
  console.error(error instanceof Error ? error.message : "Backend contract probe failed.");
  process.exitCode = 1;
});
