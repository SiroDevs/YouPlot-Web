import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

if (process.env.SUPABASE_STAGING !== "true") throw new Error("Set SUPABASE_STAGING=true to run this staging-only probe.");
const supabaseUrl = requiredEnv("NEXT_PUBLIC_SUPABASE_URL");
const anonKey = requiredEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
const ownerToken = requiredEnv("SUPABASE_OWNER_ACCESS_TOKEN");
const owner = createClient(supabaseUrl, anonKey, { accessToken: async () => ownerToken });
const serviceRoleKey = requiredEnv("SUPABASE_SERVICE_ROLE_KEY");
const admin = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
});
const mediaIds = [randomUUID(), randomUUID()];
const pngBytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=", "base64");
let beaconId;

// Races two uploaded photos against a one-photo plan cap and cleans the staging beacon.
async function runProbe() {
  try {
    await requireOnePhotoPlan();
    beaconId = await createProbeBeacon();
    const uploadAttempts = await Promise.all(mediaIds.map(uploadOwnerProbePhoto));
    const acceptedUploads = uploadAttempts.filter((attempt) => attempt.status === 200);
    const deniedUploads = uploadAttempts.filter((attempt) => attempt.status === 403);
    await removeProbePhotos();
    await Promise.all(mediaIds.map(uploadServiceProbePhoto));
    const commits = await Promise.all(mediaIds.map(commitProbePhoto));
    const accepted = commits.filter((commit) => commit.success).length;
    const rejectedAtLimit = commits.filter((commit) => commit.status === 403 && commit.code === "media_limit").length;
    const activeMediaCount = await countActiveMedia();
    const report = {
      storageUploadsAccepted: acceptedUploads.length,
      storageUploadsDeniedAtCap: deniedUploads.length,
      commitsAccepted: accepted,
      commitsDeniedAtCap: rejectedAtLimit,
      activeMediaCount,
    };
    console.log(JSON.stringify(report, null, 2));
    if (acceptedUploads.length !== 1 || deniedUploads.length !== 1 ||
        accepted !== 1 || rejectedAtLimit !== 1 || activeMediaCount !== 1) process.exitCode = 1;
  } finally {
    await cleanupProbe();
  }
}

// Requires the disposable staging owner's effective plan cap to be one photo.
async function requireOnePhotoPlan() {
  const { data, error } = await owner.rpc("my_plan");
  const plan = Array.isArray(data) ? data[0] : data;
  if (error || Number(plan?.max_media_per_beacon) !== 1) {
    throw new Error("Set the staging owner's effective max_media_per_beacon to 1 before running this probe.");
  }
}

// Creates a short-lived staging beacon for the signed-in owner.
async function createProbeBeacon() {
  const { data, error } = await owner.functions.invoke("beacon-create", {
    body: {
      client_ref: `media-race:${randomUUID()}`,
      alias: "Media race probe",
      title: "Temporary staging validation",
      sport: "RUNNING",
      chat_mode: "off",
      show_speed: false,
      expires_in_hours: 1,
    },
  });
  if (typeof data?.beacon_id === "string") beaconId = data.beacon_id;
  if (error || typeof data?.beacon_id !== "string") throw new Error("Could not create the temporary staging beacon.");
  return data.beacon_id;
}

// Tests concurrent owner uploads against the Storage plan-cap policy.
async function uploadOwnerProbePhoto(mediaId) {
  const { error } = await owner.storage.from("beacon-media").upload(
    `${beaconId}/${mediaId}.png`, pngBytes, { contentType: "image/png", upsert: false },
  );
  return { status: error ? Number(error.statusCode) : 200 };
}

// Seeds two objects as admin so the owner commit requests can race independently of Storage admission.
async function uploadServiceProbePhoto(mediaId) {
  const { error } = await admin.storage.from("beacon-media").upload(
    `${beaconId}/${mediaId}.png`, pngBytes, { contentType: "image/png", upsert: false },
  );
  if (error) throw new Error("Could not seed a temporary commit-race photo.");
}

// Commits one candidate and extracts the Edge Function's status and error code.
async function commitProbePhoto(mediaId) {
  const { data, error } = await owner.functions.invoke("beacon-media-commit", {
    body: { beacon_id: beaconId, media_id: mediaId, mime: "image/png" },
  });
  if (!error) return { success: data?.existing === false, status: 201, code: null };
  const response = error.context instanceof Response ? error.context.clone() : null;
  const body = response ? await response.json().catch(() => null) : null;
  return { success: false, status: response?.status ?? null, code: body?.error ?? error.name };
}

// Counts active metadata rows through the owner's RLS-protected read policy.
async function countActiveMedia() {
  const { count, error } = await owner.from("beacon_media")
    .select("id", { count: "exact", head: true }).eq("beacon_id", beaconId).is("deleted_at", null);
  if (error || count === null) throw new Error("Could not verify the committed staging media count.");
  return count;
}

// Removes both uploaded objects before deleting the temporary beacon.
async function cleanupProbe() {
  if (!beaconId) return;
  let cleanupFailed = false;
  try {
    await removeProbePhotos();
  } catch {
    cleanupFailed = true;
  }
  try {
    const { error } = await owner.functions.invoke("beacon-end", {
      body: { beacon_id: beaconId, retain_hours: 0 },
    });
    cleanupFailed ||= Boolean(error);
  } catch {
    cleanupFailed = true;
  }
  if (cleanupFailed) {
    console.error(`Cleanup failed for temporary beacon ${beaconId}; remove its media and beacon from staging.`);
    process.exitCode = 1;
  }
}

// Removes all probe photos through the private service client, including partially uploaded test objects.
async function removeProbePhotos() {
  if (!beaconId) return;
  const paths = mediaIds.map((mediaId) => `${beaconId}/${mediaId}.png`);
  try {
    const { error } = await admin.storage.from("beacon-media").remove(paths);
    if (error) throw new Error("Could not remove temporary race-probe photos.");
  } catch (error) {
    throw new Error("Could not remove temporary race-probe photos.", { cause: error });
  }
}

// Reads a required environment value without printing it.
function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} before running this staging probe.`);
  return value;
}

runProbe().catch((error) => {
  console.error(error instanceof Error ? error.message : "Media commit race probe failed.");
  process.exitCode = 1;
});
