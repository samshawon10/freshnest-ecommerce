import { test, expect } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { products, categories, transfer } from "@freshnest/shared";
import { recommend } from "../server/src/modules/basket/recommend.js";
let server: ViteDevServer;
test.beforeAll(async () => {
  server = await createServer({
    root: "client",
    server: { port: 5174, strictPort: true },
  });
  await server.listen();
});
test.afterAll(async () => {
  await server?.close();
});
// Transport isolation only. MongoDB routes are covered separately with Supertest.
test.beforeEach(async ({ page }) => {
  await page.route("**/api/v1/basket/options", (r) =>
    r.fulfill({ json: { data: { categories, products } } }),
  );
  await page.route("**/api/v1/basket/recommendations?*", (r) => {
    const q = new URL(r.request().url()).searchParams;
    return r.fulfill({
      json: {
        data: recommend(
          { categories, products },
          r.request().postDataJSON(),
          Number(q.get("household")) * Number(q.get("days")),
          q.get("mode") === "check",
        ),
      },
    });
  });
});
for (const width of [390, 768, 1440]) {
  test(
    "home, recommendations, editing and transfer boundary at " + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      await expect(page.getByRole("main", { name: "FreshNest" })).toBeVisible();
      await expect(page.locator(".tiles a")).toHaveCount(6);
      const fits = async () =>
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBe(width);
      await fits();
      const button = page.getByRole("button", {
        name: width <= 800 ? "Menu" : "All categories",
        exact: true,
      });
      await button.focus();
      await page.keyboard.press("Enter");
      await expect(
        page.getByRole("navigation", { name: "Browse" }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(button).toBeFocused();
      await page.getByRole("searchbox").fill("Potato");
      await page.getByRole("searchbox").press("Enter");
      await expect(page.locator(".cards article")).toHaveCount(1);
      await page.getByRole("button", { name: "Add Bogura Potato" }).click();
      await page.getByRole("link", { name: /My basket/ }).click();
      await expect(page.getByText("৳45", { exact: true })).toBeVisible();
      await fits();
      await page.getByLabel("vegan", { exact: true }).check();
      await page.getByRole("button", { name: "Generate basket" }).click();
      await expect(
        page.getByRole("heading", { name: "Review your basket" }),
      ).toBeVisible();
      await expect(page.locator(".planLine")).toHaveCount(3);
      await expect(page.locator(".summary")).toContainText("৳589");
      await page
        .getByRole("button", { name: "Decrease Bogura Potato" })
        .click();
      await expect(page.locator(".summary")).toContainText("৳544");
      await page.getByRole("button", { name: "Remove Red Lentils" }).click();
      await expect(page.locator(".summary")).toContainText("৳384");
      await fits();
      const calls: unknown[] = [];
      await page.route("**/api/v1/cart/transfer", (r) => {
        calls.push(transfer.parse(r.request().postDataJSON()));
        return r.fulfill({
          status: 404,
          json: { error: { code: "NOT_FOUND", message: "pending" } },
        });
      });
      await page.getByRole("button", { name: "Transfer to cart" }).click();
      await expect(page.getByRole("alert")).toContainText("pending Member 4");
      expect(calls).toHaveLength(1);
      await page.getByRole("button", { name: "Edit plan" }).click();
      await expect(page.locator(".planLine")).toHaveCount(1);
      await page.getByLabel("Budget").first().fill("1");
      await expect(
        page.getByRole("button", { name: "Generate basket" }),
      ).toBeDisabled();
    },
  );
}
test("loading, failure, retry, empty budget and local image recovery", async ({
  page,
}) => {
  let failures = 0;
  await page.route("**/api/v1/basket/options", async (r) => {
    if (failures++ < 2)
      return r.fulfill({
        status: 503,
        json: { error: { code: "DATABASE_UNAVAILABLE", message: "offline" } },
      });
    await r.fallback();
  });
  await page.route("**/images/market.webp", (r) => r.abort());
  await page.goto("/");
  await expect(page.getByText("Loading…")).toBeVisible();
  await expect(page.locator(".heroPhoto")).toHaveAttribute(
    "src",
    "/images/fallback.svg",
  );
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.locator(".tiles a")).toHaveCount(6);
  await page.locator(".hero").getByText("Smart Basket").click();
  await page.getByLabel("Budget").first().fill("1");
  await page.getByRole("button", { name: "Generate basket" }).click();
  await expect(page.getByText(/No items selected/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Transfer to cart" }),
  ).toBeDisabled();
});
