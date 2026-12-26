import { place } from "../server/test/order-fixtures.js";
import { isolatedDatabase } from "../server/test/isolated.js";
import { createApp } from "../server/src/app.js";
import { seedDevelopment } from "../server/src/fixtures.js";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
let db: Awaited<ReturnType<typeof isolatedDatabase>>;
let backend: ReturnType<typeof createApp>;
const password = randomUUID();
import { test, expect } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { products, categories, transfer } from "@freshnest/shared";
import { recommend } from "../server/src/modules/basket/recommend.js";
let server: ViteDevServer;
test.beforeAll(async () => {
  test.setTimeout(240000);
  db = await isolatedDatabase("browser");
  await seedDevelopment(password);
  backend = createApp({
    NODE_ENV: "test",
    CLIENT_ORIGIN: "http://localhost:5174",
    MONGODB_URI: db.getUri("freshnest_test_browser"),
    JWT_SECRET: randomUUID(),
    PORT: 4000,
  });
  backend.server.listen(0, "127.0.0.1");
  await once(backend.server, "listening");
  const address = backend.server.address();
  if (!address || typeof address === "string")
    throw Error("No isolated backend");
  const target = "http://127.0.0.1:" + address.port;
  server = await createServer({
    root: "client",
    server: {
      port: 5174,
      strictPort: true,
      proxy: { "/api": target, "/socket.io": target },
    },
  });
  await server.listen();
});
test.afterAll(async () => {
  await server?.close();
  await backend?.io.close();
  await mongoose.disconnect();
  await db?.stop();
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

for (const width of [390, 768, 1440]) {
  test(
    "password authentication and protected navigation " + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/account");
      await expect(page).toHaveURL(/\/login$/);
      const main = page.getByRole("main");
      const capture = async (name: string) => {
        await page.evaluate(() => document.fonts.ready);
        await expect(main.locator("img")).toBeVisible();
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBe(width);
        await page.screenshot({
          path: ".cache/" + name + width + ".png",
          fullPage: true,
        });
      };
      await expect(
        main.getByRole("heading", { name: "Welcome back" }),
      ).toBeVisible();
      await expect(
        main.getByRole("button", { name: "Continue with Google" }),
      ).toBeDisabled();
      await capture("login");
      await main.getByRole("link", { name: "Create an account" }).click();
      await expect(main.getByLabel("Full name")).toBeVisible();
      await capture("register");
      const email = "shopper" + width + "@example.test";
      await main.getByLabel("Full name").fill("Test Shopper");
      await page.keyboard.press("Tab");
      await expect(main.getByLabel("Email address")).toBeFocused();
      await page.keyboard.type(email);
      await main.getByLabel("Password", { exact: true }).fill("short");
      await main.getByRole("button", { name: "Create account" }).click();
      await expect(main.getByRole("alert")).toContainText("12 characters");
      await main.locator("input[name=password]").fill(password);
      await main.getByRole("button", { name: "Create account" }).click();
      await expect(main.getByText("Signed in successfully")).toBeVisible();
      await page.reload();
      await expect(main.getByText(email)).toBeVisible();
      await page.goto("/admin/orders");
      await expect(page).toHaveURL(/\/account$/);
      await main.getByRole("button", { name: "Sign out" }).click();
      await expect(main.getByText(/signed out/)).toBeVisible();
      await main.getByLabel("Email address").fill(email);
      await main.getByLabel("Password", { exact: true }).fill(randomUUID());
      await main.getByRole("button", { name: "Sign in" }).click();
      await expect(main.getByRole("alert")).toContainText("incorrect");
      await main.getByLabel("Password", { exact: true }).fill(password);
      await main.getByRole("button", { name: "Sign in" }).click();
      await expect(main.getByText(email)).toBeVisible();
    },
  );
}
test("admin dashboard, redirects and pending login feedback", async ({
  page,
}) => {
  test.setTimeout(90000);
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/login$/);
  const main = page.getByRole("main");
  await main.getByLabel("Email address").fill("admin@freshnest.test");
  await main.getByLabel("Password", { exact: true }).fill(password);
  let resume!: () => void;
  const waiting = new Promise<void>((resolve) => {
    resume = resolve;
  });
  await page.route("**/api/v1/auth/login", async (r) => {
    await waiting;
    await r.continue();
  });
  await main.getByRole("button", { name: "Sign in" }).click();
  try {
    await expect(
      main.getByRole("button", { name: "Please wait…" }),
    ).toBeDisabled();
  } finally {
    resume();
  }

  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByText("No orders in this period.")).toBeVisible();
  await page.screenshot({ path: ".cache/admin-empty.png", fullPage: true });
  for (let i = 0; i < 14; i++) {
    const placed = await place(
      new Date(Date.now() - i * 86400000),
      (
        [
          "delivered",
          "confirmed",
          "shipped",
          "delivered",
          "packed",
          "pending",
          "cancelled",
        ] as const
      )[i % 7],
      ((i * 3) % 8) + 1,
      i % 5,
    );
    if (i % 7 < 5) await placed.pay();
  }
  let unlock!: () => void;
  const blocked = new Promise<void>((resolve) => {
    unlock = resolve;
  });
  await page.route(
    "**/api/v1/admin/summary?*",
    async (r) => {
      await blocked;
      await r.fulfill({
        status: 503,
        json: { error: { message: "unavailable", code: "UNAVAILABLE" } },
      });
    },
    { times: 1 },
  );
  await page.getByLabel("Date range").selectOption("7");
  try {
    await expect(
      page.getByRole("status", { name: "Loading analytics" }),
    ).toBeVisible();
  } finally {
    unlock();
  }
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.locator(".adm tbody tr")).toHaveCount(5);
  await page.getByLabel("Chart metric").selectOption("gross");
  await expect(page.locator(".plot")).toHaveAttribute(
    "aria-label",
    /Gross sales/,
  );
  await page.getByLabel("Chart metric").selectOption("revenue");
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 960 });
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator(".recharts-area-curve")).toBeVisible();
    await page.waitForTimeout(300);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    await page.screenshot({
      path: ".cache/admin" + width + ".png",
      fullPage: true,
    });
    if (width < 1060) {
      const menu = page.getByRole("button", { name: "Open navigation" });
      await menu.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toBeHidden();
    } else {
      await page.getByLabel("Toggle sidebar").click();
      await expect(page.locator(".adm")).toHaveClass(/compact/);
      await page.getByLabel("Toggle sidebar").click();
    }
  }
  await page.getByRole("button", { name: "Admin profile" }).click();
  await page.getByRole("link", { name: "My account" }).click();
  await expect(page.getByText("Administrator account")).toBeVisible();
  await page.getByRole("link", { name: "Inventory", exact: true }).click();
  await expect(page.getByText("This section is coming soon.")).toBeVisible();
  await page.getByText("Back to overview").click();
  await page.getByRole("button", { name: "Admin profile" }).click();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Admin profile" }),
  ).toBeFocused();
  await page.getByRole("button", { name: "Admin profile" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/login.*signedOut/);
});
