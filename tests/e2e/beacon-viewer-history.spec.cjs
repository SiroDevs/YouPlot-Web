const { expect, test } = require("@playwright/test");
const { slugFor } = require("./beacon-chat-fixtures.cjs");

// Loads the older sequence pages missing from the bounded server-rendered snapshot.
test("replays the full trail for an ended beacon", async ({ page }) => {
  const historyCursors = [];
  await page.route("**/rest/v1/rpc/get_points_since", async (route) => {
    const request = route.request().postDataJSON();
    historyCursors.push(request.p_seq);
    const allPoints = Array.from({ length: 1003 }, (_, index) => {
      const seq = index + 1;
      return {
        seq, recorded_at: new Date(Date.now() - (1003 - seq) * 5_000).toISOString(),
        lat: -1.286 + seq / 100_000, lng: 36.817, accuracy: 8,
        speed: null, bearing: null, altitude: null, battery: null
      };
    });
    const points = allPoints.filter((point) => point.seq > request.p_seq).slice(0, 1000);
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(points) });
  });
  await page.goto(`/b/${slugFor("h")}`);
  await expect(page.locator("main.viewer-main .beacon-state-time").first()).toContainText("Ended");
  await expect(page.locator(".beacon-history li")).toHaveCount(5);
  await expect.poll(() => historyCursors.length).toBe(2);
  expect(historyCursors).toEqual([0, 1000]);
});
