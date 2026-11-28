const { expect, test } = require("@playwright/test");

// Creates a valid test capability slug carrying one lifecycle state prefix.
const slugFor = (prefix) => `${prefix}${"a".repeat(21)}`;

// Seeds an authenticated Revision 2 account session in the Supabase browser cookie.
async function seedSignedInAccount(page) {
  await page.addInitScript(() => {
    const session = {
      access_token: "fixture-access-token", token_type: "bearer", expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: "fixture-refresh-token",
      user: { id: "f31904e7-794b-4815-9519-4da667f8d800", aud: "authenticated", role: "authenticated", is_anonymous: false }
    };
    const encoded = btoa(JSON.stringify(session)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
    document.cookie = `sb-127-auth-token=base64-${encoded}; path=/; SameSite=Lax`;
  });
}

// Confirms the live snapshot and current-location state render from mocked data.
test("renders a live beacon", async ({ page }) => {
  const response = await page.goto(`/b/${slugFor("l")}`);
  await expect(page.locator(".beacon-status-live").first()).toHaveText("Live");
  await expect(page.locator(".beacon-plan-day").first()).toHaveText("Day 2 of 4");
  await expect(page.getByRole("region", { name: "Activity map" }).locator(".beacon-map-freshness"))
    .toHaveText("Location is current");
  expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow");
});

// Warns viewers when the latest broadcaster battery sample is below fifteen percent.
test("shows a low-battery warning when telemetry is available", async ({ page }) => {
  await page.goto(`/b/${slugFor("b")}`);
  await expect(page.locator(".beacon-low-battery")).toHaveText("The broadcaster’s battery is low (12% remaining).");
});

// Keeps the warning hidden when battery telemetry is at the low-battery threshold.
test("does not warn at fifteen percent battery", async ({ page }) => {
  await page.goto(`/b/${slugFor("q")}`);
  await expect(page.locator(".beacon-low-battery")).toHaveCount(0);
});

// Confirms an old live fix is presented as stale rather than current.
test("renders a stale live beacon", async ({ page }) => {
  await page.goto(`/b/${slugFor("s")}`);
  await expect(page.locator(".beacon-status-live")).toHaveText("Live");
  await expect(page.locator(".beacon-map-freshness")).toHaveText(/Last seen 1 hr \d+ min ago/);
});

// Confirms paused and ended states retain their lifecycle timestamps.
test("renders a paused beacon", async ({ page }) => {
  await page.goto(`/b/${slugFor("p")}`);
  await expect(page.locator(".beacon-status-paused")).toHaveText("Paused");
  await expect(page.locator("main.viewer-main .beacon-state-time").first()).toContainText("Paused since");
});

test("renders an ended beacon", async ({ page }) => {
  await page.goto(`/b/${slugFor("e")}`);
  await expect(page.locator(".beacon-status-ended")).toHaveText("Ended");
  await expect(page.locator("main.viewer-main .beacon-state-time").first()).toContainText("Ended");
});

// Confirms missing slugs never expose a snapshot view.
test("renders the unavailable state for an expired beacon", async ({ page }) => {
  await page.goto(`/b/${slugFor("x")}`);
  await expect(page.getByRole("heading", { name: "This link is unavailable" })).toBeVisible();
});

// Confirms polling backfill recovers after a failed request and deduplicates retries.
test("recovers missed points through polling without duplicates", async ({ page }) => {
  let backfillAttempts = 0;
  await page.routeWebSocket("**/realtime/v1/websocket*", (socket) => {
    void socket.close({ code: 1006, reason: "Realtime is unavailable in this fixture" });
  });
  await page.route("**/rest/v1/rpc/get_points_since", async (route) => {
    backfillAttempts += 1;
    if (backfillAttempts === 1) {
      await route.abort("failed");
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([{
        seq: 2, recorded_at: new Date().toISOString(), lat: -1.287, lng: 36.818,
        accuracy: 7, speed: null, bearing: null, altitude: null
      }])
    });
  });
  await page.goto(`/b/${slugFor("r")}`);
  await expect(page.getByText("Using periodic updates", { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".beacon-history li")).toHaveCount(2, { timeout: 20_000 });
  await page.waitForTimeout(9_000);
  await expect(page.locator(".beacon-history li")).toHaveCount(2);
  expect(backfillAttempts).toBeGreaterThan(1);
});

// Confirms browser link rotation retains the session's original offline queue key.
test("rotates a broadcaster link without rekeying its offline queue", async ({ page }) => {
  const oldSlug = "a".repeat(22);
  const newSlug = "b".repeat(22);
  await seedSignedInAccount(page);
  await page.addInitScript((owner) => {
    window.sessionStorage.setItem("youplot-live-beacon-owner", JSON.stringify(owner));
  }, {
    beaconId: "b4b3ef74-2bb7-42c1-a744-78ac253fa1b1",
    clientRef: "web:22222222-2222-4222-8222-222222222222",
    slug: oldSlug,
    shareUrl: `http://127.0.0.1:3100/b/${oldSlug}`,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    nextSequence: 2
  });
  await page.route("**/rest/v1/rpc/rotate_beacon_slug", async (route) => {
    expect(route.request().headers().authorization).toBe("Bearer fixture-access-token");
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ slug: newSlug })
    });
  });
  page.on("dialog", async (dialog) => {
    expect(dialog.message()).toContain("existing link will stop working immediately");
    await dialog.accept();
  });
  await page.goto("/go");
  await page.getByRole("button", { name: "Reset share link" }).click();
  await expect(page.locator("#beacon-share-url")).toHaveValue(`http://127.0.0.1:3100/b/${newSlug}`);
  const savedOwner = await page.evaluate(() => JSON.parse(window.sessionStorage.getItem("youplot-live-beacon-owner")));
  expect(savedOwner.slug).toBe(newSlug);
  expect(savedOwner.beaconId).toBe("b4b3ef74-2bb7-42c1-a744-78ac253fa1b1");
  expect(savedOwner.clientRef).toBe("web:22222222-2222-4222-8222-222222222222");
  expect(savedOwner.token).toBeUndefined();
});

// Confirms untrusted chat markup is rendered as plain text.
test("renders chat messages without interpreting HTML", async ({ page }) => {
  const unsafeText = "<img src=x onerror=window.__xss=true>";
  await page.route("**/rest/v1/rpc/get_chat", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify([{
      id: "150a5e19-2932-477d-980e-c48d6a613f06", sender_kind: "viewer", sender_name: "Test viewer",
      body: unsafeText, created_at: new Date().toISOString()
    }])
  }));
  await page.goto(`/b/${slugFor("c")}`);
  await page.getByRole("button", { name: "Open chat" }).click();
  await expect(page.locator(".beacon-chat-message p")).toHaveText(unsafeText);
  await expect(page.locator(".beacon-chat-message img")).toHaveCount(0);
  expect(await page.evaluate(() => window.__xss ?? false)).toBe(false);
});


// Confirms the viewer sees the localized response to chat rate limiting.
test("shows rate-limit feedback when sending chat", async ({ page }) => {
  await seedSignedInAccount(page);
  await page.route("**/rest/v1/rpc/get_chat", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: "[]"
  }));
  await page.route("**/rest/v1/profiles?**", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify([{ display_name: "Fixture Account", name_set: true }])
  }));
  await page.route("**/rest/v1/rpc/post_chat_message", (route) => route.fulfill({
    status: 400,
    contentType: "application/json",
    body: JSON.stringify({ message: "rate_limited", code: "P0001", details: null, hint: null })
  }));
  await page.goto(`/b/${slugFor("c")}`);
  await page.getByRole("button", { name: "Open chat" }).click();
  await page.getByLabel("Message").fill("Hello");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.locator(".beacon-chat-error")).toHaveText("Please wait before sending another message.");
});

// Confirms an expired gallery URL triggers a refresh and loads its replacement.
test("refreshes an expired signed gallery URL", async ({ page }) => {
  const slug = slugFor("g");
  const mediaId = "150a5e19-2932-477d-980e-c48d6a613f06";
  const expiredUrl = "http://127.0.0.1:3100/mock/photo-expired.png";
  const refreshedUrl = "http://127.0.0.1:3100/mock/photo-refreshed.png";
  let mediaRequests = 0;
  await page.route(`**/api/beacon/${slug}/media`, async (route) => {
    mediaRequests += 1;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ media: [{
        id: mediaId, mime: "image/png", bytes: 68, width: 1, height: 1, lat: -1.2864, lng: 36.8172,
        caption: "Camp", taken_at: null, created_at: new Date().toISOString(),
        url: mediaRequests === 1 ? expiredUrl : refreshedUrl
      }] })
    });
  });
  await page.route(expiredUrl, (route) => route.fulfill({ status: 403, body: "expired" }));
  await page.route(refreshedUrl, (route) => route.fulfill({
    status: 200,
    contentType: "image/png",
    body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/pWQAAAAASUVORK5CYII=", "base64")
  }));
  await page.goto(`/b/${slug}`);
  await expect(page.locator(".beacon-gallery-grid img")).toHaveAttribute("src", refreshedUrl, { timeout: 10_000 });
  expect(mediaRequests).toBeGreaterThan(1);
});
