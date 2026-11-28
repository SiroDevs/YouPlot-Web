const { expect, test } = require("@playwright/test");
const { seedSignedInAccount } = require("./beacon-chat-fixtures.cjs");

const owner = {
  beaconId: "b4b3ef74-2bb7-42c1-a744-78ac253fa1b1",
  clientRef: "web:22222222-2222-4222-8222-222222222222",
  slug: "a".repeat(22),
  shareUrl: `http://127.0.0.1:3100/b/${"a".repeat(22)}`,
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  nextSequence: 2
};

// Loads a signed-in owner session so stop-sharing actions are available.
async function openOwnedBeacon(page) {
  await seedSignedInAccount(page);
  await page.addInitScript((credentials) => {
    window.sessionStorage.setItem("youplot-live-beacon-owner", JSON.stringify(credentials));
  }, owner);
  await page.goto("/go");
  await page.getByRole("button", { name: "End beacon" }).waitFor();
}

// Captures the retention request and responds with a completed end action.
async function captureEndRequest(page) {
  let payload;
  await page.route("**/functions/v1/beacon-end", async (route) => {
    payload = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ deleted: payload.retain_hours === 0, status: "ended" })
    });
  });
  return () => payload;
}

// Keeps the default seven-day replay window when ending a beacon.
test("uses seven-day replay retention by default", async ({ page }) => {
  const endPayload = await captureEndRequest(page);
  await openOwnedBeacon(page);
  await page.getByRole("button", { name: "End beacon" }).click();
  await expect(page.getByLabel("7 days (recommended)")).toBeChecked();
  await page.getByRole("button", { name: "Keep for selected period" }).click();
  await expect.poll(() => endPayload()?.retain_hours).toBe(168);
  await expect(page.getByText("This beacon has ended.")).toBeVisible();
});

for (const option of [{ label: "1 hour", hours: 1 }, { label: "24 hours", hours: 24 }]) {
  test(`applies the selected ${option.label} replay window`, async ({ page }) => {
    const endPayload = await captureEndRequest(page);
    await openOwnedBeacon(page);
    await page.getByRole("button", { name: "End beacon" }).click();
    await page.getByLabel(option.label).check();
    await page.getByRole("button", { name: "Keep for selected period" }).click();
    await expect.poll(() => endPayload()?.retain_hours).toBe(option.hours);
  });
}

// Requires confirmation before requesting immediate beacon and media deletion.
test("confirms immediate deletion before sending zero retention", async ({ page }) => {
  const endPayload = await captureEndRequest(page);
  await openOwnedBeacon(page);
  page.on("dialog", async (dialog) => {
    expect(dialog.message()).toContain("trip photos, and data now");
    await dialog.accept();
  });
  await page.getByRole("button", { name: "End beacon" }).click();
  await page.getByRole("button", { name: "Delete now" }).click();
  await expect.poll(() => endPayload()?.retain_hours).toBe(0);
  await expect(page.getByText("This beacon has ended.")).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("youplot-live-beacon-owner"))).toBeNull();
});
