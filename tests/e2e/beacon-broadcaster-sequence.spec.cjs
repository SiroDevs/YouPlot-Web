const { expect, test } = require("@playwright/test");
const { seedSignedInAccount } = require("./beacon-chat-fixtures.cjs");

test("resumes browser sequence from owner-authorized beacon state", async ({ page }) => {
  await seedSignedInAccount(page);
  const response = await page.goto("/go");
  expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
  expect(response?.headers()["permissions-policy"]).toContain("geolocation=(self)");
  await page.getByLabel("Name shown to viewers").fill("Test broadcaster");
  await page.getByRole("button", { name: "Start sharing" }).click();
  await expect.poll(async () => page.evaluate(() => {
    const owner = JSON.parse(sessionStorage.getItem("youplot-live-beacon-owner") ?? "null");
    return owner?.nextSequence;
  })).toBe(43);
});
