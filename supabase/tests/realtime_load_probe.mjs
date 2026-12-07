import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

if (process.env.SUPABASE_STAGING !== "true") throw new Error("Set SUPABASE_STAGING=true to run this staging-only probe.");
const supabaseUrl = requiredEnv("NEXT_PUBLIC_SUPABASE_URL");
const anonKey = requiredEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
const ownerToken = requiredEnv("SUPABASE_OWNER_ACCESS_TOKEN");
const viewerCount = boundedEnv("SUPABASE_LOAD_VIEWERS", 200, 200, 1000);
const pointCount = boundedEnv("SUPABASE_LOAD_POINTS", 5, 1, 50);
const timeoutMs = boundedEnv("SUPABASE_LOAD_TIMEOUT_MS", 60_000, 5_000, 180_000);
const owner = createClient(supabaseUrl, anonKey, { accessToken: async () => ownerToken });
const viewerClients = [];
const receivedSequences = [];
const deliveryLatencies = [];
const sentAtBySequence = new Map();
let anonymousAuthClient;
let beaconId;
let connectedViewers = 0;

// Runs a staging-only point fan-out probe and deletes its temporary beacon.
async function runProbe() {
  try {
    const beacon = await createProbeBeacon();
    beaconId = beacon.id;
    const subscriptionsStartedAt = Date.now();
    await connectAnonymousViewers(beacon.slug);
    const subscriptionDurationMs = Date.now() - subscriptionsStartedAt;
    const points = await sendSyntheticPoints(beacon.id);
    const deliveryWaitStartedAt = Date.now();
    await waitForPointDelivery(points.map((point) => point.seq));
    const report = buildReport(points.length, subscriptionDurationMs, deliveryWaitStartedAt);
    console.log(JSON.stringify(report, null, 2));
    if (report.connectedViewers !== viewerCount || report.missingDeliveries > 0) process.exitCode = 1;
  } finally {
    await closeViewers();
    const cleanupResults = await Promise.allSettled([deleteProbeBeacon(), deleteAnonymousUser()]);
    if (cleanupResults.some((result) => result.status === "rejected")) {
      console.error("Probe cleanup was incomplete; check the temporary beacon and Auth user in staging.");
      process.exitCode = 1;
    }
    await anonymousAuthClient?.auth.signOut({ scope: "local" });
  }
}

// Creates a uniquely named, short-lived beacon for a disposable staging owner.
async function createProbeBeacon() {
  const { data, error } = await owner.functions.invoke("beacon-create", {
    body: {
      client_ref: `load-probe:${randomUUID()}`,
      alias: "Realtime load probe",
      title: "Temporary staging load test",
      sport: "RUNNING",
      chat_mode: "off",
      show_speed: false,
      expires_in_hours: 1,
    },
  });
  if (error || typeof data?.beacon_id !== "string" || typeof data?.slug !== "string") {
    throw new Error("Beacon creation failed. Check staging access and the test owner's plan capacity.");
  }
  return { id: data.beacon_id, slug: data.slug };
}

// Creates one anonymous viewer session and fans it out over many Realtime clients.
async function connectAnonymousViewers(slug) {
  anonymousAuthClient = createClient(supabaseUrl, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data, error } = await anonymousAuthClient.auth.signInAnonymously();
  const viewerToken = data.session?.access_token;
  if (error || !viewerToken) throw new Error("Anonymous viewer sign-in failed; check staging Auth settings.");

  const concurrentConnections = 20;
  for (let offset = 0; offset < viewerCount; offset += concurrentConnections) {
    const batchCount = Math.min(concurrentConnections, viewerCount - offset);
    const batch = Array.from({ length: batchCount }, () => createViewer(slug, viewerToken));
    await Promise.all(batch);
  }
}

// Joins the private beacon channel and records the point sequences it receives.
async function createViewer(slug, viewerToken) {
  const client = createClient(supabaseUrl, anonKey, { accessToken: async () => viewerToken });
  viewerClients.push(client);
  await client.realtime.setAuth(viewerToken);
  const received = new Set();
  receivedSequences.push(received);
  const channel = client.channel(`beacon:${slug}`, { config: { private: true } });
  channel.on("broadcast", { event: "point" }, ({ payload }) => {
    const sequence = Number(payload.seq);
    const sentAt = sentAtBySequence.get(sequence);
    if (sentAt === undefined || received.has(sequence)) return;
    received.add(sequence);
    deliveryLatencies.push(Math.max(0, Date.now() - sentAt));
  });
  const subscription = waitForSubscription();
  let countedAsConnected = false;
  channel.subscribe((status, error) => {
    if (status === "SUBSCRIBED") {
      if (!countedAsConnected) {
        connectedViewers++;
        countedAsConnected = true;
      }
      subscription.resolve();
    } else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) {
      subscription.reject(new Error(`Realtime subscription failed: ${error?.message ?? status}.`));
    }
  });
  await subscription.ready;
}

// Sends a short synthetic batch through the authenticated points Edge Function.
async function sendSyntheticPoints(id) {
  const { data, error } = await owner.functions.invoke("beacon-state", { body: { beacon_id: id } });
  const lastSequence = Number(data?.last_seq);
  if (error || !Number.isSafeInteger(lastSequence) || lastSequence < 0) throw new Error("Could not read the test beacon sequence.");
  const firstSequence = lastSequence + 1;
  const baseTime = Date.now();
  const points = Array.from({ length: pointCount }, (_, index) => ({
    seq: firstSequence + index, t: baseTime + index, lat: -1.2864 + index / 100_000, lng: 36.8172, acc: 8,
  }));
  for (const point of points) sentAtBySequence.set(point.seq, baseTime);
  const { data: result, error: uploadError } = await owner.functions.invoke("beacon-points", {
    body: { beacon_id: id, points },
  });
  if (uploadError || result?.accepted !== points.length) throw new Error("Synthetic point upload failed.");
  return points;
}

// Waits for every connected viewer or stops when the configured timeout expires.
async function waitForPointDelivery(sequences) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const complete = receivedSequences.every((received) => sequences.every((sequence) => received.has(sequence)));
    if (complete) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

// Reports connection count, missing events, and end-to-end point receipt latency.
function buildReport(pointCountSent, subscriptionDurationMs, deliveryWaitStartedAt) {
  const sortedLatencies = [...deliveryLatencies].sort((left, right) => left - right);
  const expectedDeliveries = viewerCount * pointCountSent;
  const receivedDeliveries = receivedSequences.reduce((total, received) => total + received.size, 0);
  return {
    requestedViewers: viewerCount,
    connectedViewers,
    subscriptionDurationMs,
    pointsSent: pointCountSent,
    expectedDeliveries,
    receivedDeliveries,
    missingDeliveries: expectedDeliveries - receivedDeliveries,
    deliveryWaitMs: Date.now() - deliveryWaitStartedAt,
    latencyMs: {
      p50: percentile(sortedLatencies, 50),
      p95: percentile(sortedLatencies, 95),
      p99: percentile(sortedLatencies, 99),
      max: sortedLatencies.at(-1) ?? null,
    },
  };
}

// Closes all simulated viewer channels after the measurement finishes.
async function closeViewers() {
  await Promise.allSettled(viewerClients.map((client) => client.removeAllChannels()));
}

// Deletes the temporary beacon and its synthetic point rows.
async function deleteProbeBeacon() {
  if (!beaconId) return;
  const { error } = await owner.functions.invoke("beacon-end", {
    body: { beacon_id: beaconId, retain_hours: 0 },
  });
  if (error) throw new Error(`Could not delete temporary beacon ${beaconId}.`);
}

// Removes the temporary anonymous Auth user created for the simulated viewers.
async function deleteAnonymousUser() {
  if (!anonymousAuthClient) return;
  const { error } = await anonymousAuthClient.functions.invoke("account-delete", { body: { confirm: "DELETE" } });
  if (error) throw new Error("Could not remove the staging anonymous test user.");
}

// Waits for a Realtime channel subscription and rejects failed or stalled joins.
function waitForSubscription() {
  let resolveReady, rejectReady;
  const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  const timeout = setTimeout(() => rejectReady(new Error("Realtime subscription timed out.")), timeoutMs);
  return {
    ready: ready.finally(() => clearTimeout(timeout)),
    resolve: resolveReady,
    reject: rejectReady,
  };
}

// Computes a nearest-rank latency percentile.
function percentile(values, percentileValue) {
  return values.length === 0 ? null : values[Math.ceil((percentileValue / 100) * values.length) - 1];
}

// Reads a required environment value without printing its contents.
function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} before running this staging probe.`);
  return value;
}

// Validates a bounded integer setting from the environment.
function boundedEnv(name, defaultValue, minimum, maximum) {
  const value = Number(process.env[name] ?? defaultValue);
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${name} must be an integer from ${minimum} to ${maximum}.`);
  }
  return value;
}

runProbe().catch((error) => {
  console.error(error instanceof Error ? error.message : "Realtime load probe failed.");
  process.exitCode = 1;
});
