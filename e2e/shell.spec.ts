import { place } from "../server/test/order-fixtures.js";
import { isolatedDatabase } from "../server/test/isolated.js";
import { createApp } from "../server/src/app.js";
import { seedDevelopment } from "../server/src/fixtures.js";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
let db: Awaited<ReturnType<typeof isolatedDatabase>>;
let backend: ReturnType<typeof createApp>;
const password = randomUUID();
import { test, expect } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { products, categories, transfer } from "@freshnest/shared";
import { recommend } from "../server/src/modules/basket/recommend.js";
import { Conversation, Order, Product, User } from "../server/src/models.js";
let server: ViteDevServer;
const liveSupportSockets = (userId: string) => [...backend.io.sockets.sockets.values()]
  .filter((socket) => socket.connected && socket.data.user?.id === userId).length;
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
  }, { globalRequestLimit: 1000 });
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
      proxy: { "/api": target, "/socket.io": { target, ws: true } },
    },
  });
  await server.listen();
  mkdirSync(".cache/refined", { recursive: true });
  mkdirSync(".cache/p02-screenshots", { recursive: true });
});
test.afterAll(async () => {
  await server?.close();
  await backend?.io.close();
  await mongoose.disconnect();
  await db?.stop();
});

test("P02 catalog, filters, wishlist, verified review ownership and responsive screenshots", async ({
  page,
}) => {
  const appAddress = backend.server.address();
  if (!appAddress || typeof appAddress === "string")
    throw Error("No isolated backend");
  const base = "http://127.0.0.1:" + appAddress.port + "/api/v1";
  const product = await Product.findOne({
    slug: "miniket",
    active: true,
  }).orFail();
  const customer = await User.findOne({
    email: "customer@freshnest.test",
  }).orFail();
  const price = product.price - product.discount;
  const order = await Order.create({
    user: customer._id,
    status: "delivered",
    method: "cod",
    requestId: randomUUID(),
    delivery: {
      recipient: "Demo customer",
      phone: "01700000000",
      street: "Test Road",
      area: "Dhaka",
      district: "Dhaka",
      postcode: "1207",
    },
    deliveryFee: 0,
    total: price,
    items: [
      {
        product: product._id,
        quantity: 1,
        unitPrice: price,
        name: product.name,
        size: product.size,
        unit: product.unit,
      },
    ],
  });
  await page.route("**/api/v1/orders/review-eligible?*", (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: order.id,
            createdAt: order.createdAt.toISOString(),
            productName: product.name,
          },
        ],
      },
    }),
  );
  const browserErrors: string[] = [],
    failedRequests: string[] = [];
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      !message.text().includes("401 (Unauthorized)")
    )
      browserErrors.push(message.text());
  });
  page.on("requestfailed", (request) => {
    const error = request.failure()?.errorText ?? "";
    if (error !== "net::ERR_ABORTED")
      failedRequests.push(request.url() + " " + error);
  });
  await page.addInitScript(() => {
    const values: number[] = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) values.push(entry.startTime);
    }).observe({ type: "largest-contentful-paint", buffered: true });
    (window as any).__p02Lcp = values;
  });
  const lcp: number[] = [],
    loadMs: number[] = [];
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/products");
    await expect(
      page.getByRole("heading", { name: "Find your groceries" }),
    ).toBeVisible();
    await expect(page.locator(".catalogCard").first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.locator("main img").evaluateAll((images) => {
      for (const image of images) image.loading = "eager";
    });
    await Promise.all((await page.locator("main img").all()).map((image) => image.evaluate((node) => node.decode().catch(() => undefined))));
    lcp.push(await page.evaluate(() => (window as any).__p02Lcp?.at(-1) ?? 0));
    loadMs.push(
      await page.evaluate(
        () => performance.getEntriesByType("navigation")[0]?.loadEventEnd ?? 0,
      ),
    );
    const brokenImages = await page
      .locator("main img")
      .evaluateAll((images) =>
        images
          .filter((img: any) => !img.complete || img.naturalWidth === 0)
          .map((img: any) => img.currentSrc),
      );
    expect(brokenImages).toEqual([]);
    const overflow = await page.evaluate(() => ({
      actual: document.documentElement.scrollWidth,
      nodes: [...document.querySelectorAll("body *")]
        .map((el) => ({
          tag: el.tagName,
          cls: (el as HTMLElement).className,
          text: el.textContent?.slice(0, 40),
          right: Math.round(el.getBoundingClientRect().right),
          width: Math.round(el.getBoundingClientRect().width),
        }))
        .filter((x) => x.right > innerWidth + 1)
        .sort((a, b) => b.right - a.right)
        .slice(0, 8),
    }));
    expect(overflow.actual, JSON.stringify(overflow)).toBe(width);
    await page.screenshot({
      path: `.cache/p02-screenshots/catalog-${width}.png`,
      fullPage: true,
    });
    if (width <= 700) {
      await page.getByRole("button", { name: "Filters" }).click();
      await expect(
        page.getByRole("dialog", { name: "Filter groceries" }),
      ).toBeVisible();
      await page.screenshot({
        path: `.cache/p02-screenshots/filters-${width}.png`,
        fullPage: true,
      });
      await page
        .getByRole("dialog", { name: "Filter groceries" })
        .getByLabel("Category")
        .selectOption("grains");
      await page.getByRole("button", { name: "Apply filters" }).click();
    } else {
      await page
        .locator(".desktopFilters")
        .getByLabel("Category")
        .selectOption("grains");
    }
    await expect(page).toHaveURL(/category=grains/);
    await expect(page.locator(".catalogCard").first()).toBeVisible();
    await page.screenshot({
      path: `.cache/p02-screenshots/category-${width}.png`,
      fullPage: true,
    });
    if (width <= 700) {
      await page.getByRole("button", { name: "Clear filters" }).click();
      await expect(page).not.toHaveURL(/category=grains/);
    } else {
      await page
        .locator(".desktopFilters")
        .getByLabel("Category")
        .selectOption("");
      await expect(page).not.toHaveURL(/category=grains/);
    }
    await page.goto("/products/miniket");
    await expect(
      page.getByRole("heading", { name: "Miniket Rice" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "More in this category" }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    await page.screenshot({
      path: `.cache/p02-screenshots/product-${width}.png`,
      fullPage: true,
    });
  }
  await page.goto("/login");
  await page.getByLabel("Email address").fill("customer@freshnest.test");
  await page.getByRole("textbox", { name: "Password" }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/account$/);
  await page.goto("/products/miniket");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Saved to wishlist" }),
  ).toBeVisible();
  await page.goto("/wishlist");
  await expect(
    page.getByRole("heading", { name: "Your wishlist" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Miniket Rice" }),
  ).toBeVisible();
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.screenshot({
      path: `.cache/p02-screenshots/wishlist-${width}.png`,
      fullPage: true,
    });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
  }
  await page.goto("/products/miniket");
  await page.getByLabel("Eligible delivered order").selectOption(order.id);
  await page.getByLabel("Your review").fill("Fresh rice and good value.");
  await page.getByRole("button", { name: "Submit review" }).click();
  await expect(page.getByText("Fresh rice and good value.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit review" })).toBeVisible();
  await page.getByRole("button", { name: "Edit review" }).click();
  await page.getByLabel("Your review").fill("Edited after trying it.");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Edited after trying it.")).toBeVisible();
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.screenshot({
      path: `.cache/p02-screenshots/reviews-${width}.png`,
      fullPage: true,
    });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
  }
  await page.getByRole("button", { name: "Delete review" }).click();
  await page.locator(".swal2-confirm").click();
  await expect(page.getByText("No reviews yet.")).toBeVisible();
  await page.goto("/account");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login\?signedOut=1/);
  const secondEmail = "switch-" + randomUUID() + "@example.test";
  await page.goto("/register");
  await page.getByLabel("Full name").fill("Second customer");
  await page.getByLabel("Email address").fill(secondEmail);
  await page.getByRole("textbox", { name: "Password" }).fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/account$/);
  await page.goto("/wishlist");
  await expect(page.getByText("Your wishlist is empty.")).toBeVisible();
  await Order.deleteOne({ _id: order._id });
  const perfBackend = createApp({
    NODE_ENV: "test",
    CLIENT_ORIGIN: "http://localhost:5174",
    MONGODB_URI: db.getUri("freshnest_test_browser"),
    JWT_SECRET: randomUUID(),
    PORT: 4000,
  });
  perfBackend.server.listen(0, "127.0.0.1");
  await once(perfBackend.server, "listening");
  const perfAddress = perfBackend.server.address();
  if (!perfAddress || typeof perfAddress === "string")
    throw Error("No performance backend");
  const performanceReports = [];
  for (const concurrency of [1, 5, 10]) {
    for (const path of [
      "products?q=rice&sort=rating&limit=12",
      "products/miniket",
    ]) {
      const samples: number[] = [],
        total = 20;
      let next = 0,
        errors = 0;
      const started = performance.now();
      await Promise.all(
        Array.from({ length: concurrency }, async () => {
          while (next < total) {
            next++;
            const at = performance.now();
            try {
              const response = await fetch(
                "http://127.0.0.1:" + perfAddress.port + "/api/v1/" + path,
              );
              if (!response.ok) errors++;
              else await response.arrayBuffer();
            } catch {
              errors++;
            }
            samples.push(performance.now() - at);
          }
        }),
      );
      const elapsed = performance.now() - started,
        sorted = [...samples].sort((a, b) => a - b);
      performanceReports.push({
        path,
        concurrency,
        requests: total,
        errors,
        avgMs: samples.reduce((a, b) => a + b, 0) / samples.length,
        p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1],
        throughputPerSec: total / (elapsed / 1000),
      });
    }
  }
  await perfBackend.io.close();
  expect(browserErrors).toEqual([]);
  expect(failedRequests).toEqual([]);
  console.log(
    "P02_BROWSER",
    JSON.stringify({
      lcpMs: lcp,
      loadEventMs: loadMs,
      widths: [390, 768, 1440],
      consoleErrors: browserErrors.length,
      failedRequests: failedRequests.length,
      apiPerformance: performanceReports,
    }),
  );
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
      await expect(page).toHaveURL(/\/login(?:\?.*)?$/);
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
      await expect(page).toHaveURL(/\/account$/);
      await page.reload();
      await expect(main.getByText(email)).toBeVisible();
      const adminSession = page.waitForResponse((response) => {
        const url = new URL(response.url());
        return url.pathname === "/api/v1/auth/admin-session";
      });
      await page.goto("/admin/orders");
      expect((await adminSession).status()).toBe(403);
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
test("P03.1 customer account, address lifecycle, cache isolation and responsive screens", async ({ page }) => {
  test.setTimeout(240000);
  mkdirSync(".cache/p03.1-screenshots", { recursive: true });
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const expectedHttpConsole: string[] = [];
  const failedRequests: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (/Failed to load resource: the server responded with a status of (401|403|404)/.test(text)) expectedHttpConsole.push(text);
    else consoleErrors.push(text);
  });
  page.on("requestfailed", (request) => {
    const reason = request.failure()?.errorText ?? "";
    if (reason !== "net::ERR_ABORTED") failedRequests.push(request.url() + " " + reason);
  });
  await page.addInitScript(() => {
    (window as any).__p03Lcp = 0;
    new PerformanceObserver((list) => {
      const entry = list.getEntries().at(-1);
      if (entry) (window as any).__p03Lcp = entry.startTime;
    }).observe({ type: "largest-contentful-paint", buffered: true });
  });
  const firstEmail = "account-" + randomUUID() + "@example.test";
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto("/register");
  await page.getByLabel("Full name").fill("Dashboard Shopper");
  await page.getByLabel("Email address").fill(firstEmail);
  await page.getByRole("textbox", { name: "Password" }).fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByRole("heading", { name: "Hello, Dashboard" })).toBeVisible();
  await page.goto("/account");
  await expect(page.getByRole("heading", { name: "Hello, Dashboard" })).toBeVisible();
  await page.waitForTimeout(100);
  const coldLoad = await page.evaluate(() => ({
    navigationMs: performance.getEntriesByType("navigation")[0]?.loadEventEnd ?? 0,
    lcpMs: ((window as any).__p03Lcp as number) || performance.getEntriesByType("largest-contentful-paint").at(-1)?.startTime || 0,
  }));
  const warmLoads: { navigationMs: number; lcpMs: number }[] = [];
  for (let i = 0; i < 10; i++) {
    await page.reload();
    await expect(page.getByRole("heading", { name: "Hello, Dashboard" })).toBeVisible();
    warmLoads.push(await page.evaluate(() => ({
      navigationMs: performance.getEntriesByType("navigation")[0]?.loadEventEnd ?? 0,
      lcpMs: ((window as any).__p03Lcp as number) || performance.getEntriesByType("largest-contentful-paint").at(-1)?.startTime || 0,
    })));
  }
  const percentile = (values: number[], p: number) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1] ?? 0;
  console.log("P03.1_BROWSER_LOAD", JSON.stringify({
    environment: "local Vite development server, Edge, isolated loopback replica set",
    cold: coldLoad,
    warm: { count: warmLoads.length, navigationP50Ms: percentile(warmLoads.map((x) => x.navigationMs), .5), navigationP95Ms: percentile(warmLoads.map((x) => x.navigationMs), .95), lcpP50Ms: percentile(warmLoads.map((x) => x.lcpMs), .5), lcpP95Ms: percentile(warmLoads.map((x) => x.lcpMs), .95) },
  }));
  await page.reload();
  await expect(page.getByRole("heading", { name: "Hello, Dashboard" })).toBeVisible();

  const openAccount = page.getByRole("button", { name: "Open navigation" });
  await openAccount.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog",{name:"Account navigation"})).toBeVisible();
  await expect(page.locator("body")).toHaveCSS("overflow","hidden");
  await page.screenshot({path:".cache/refined/customer-drawer.png"});
  await page.keyboard.press("Escape");
  await expect(openAccount).toBeFocused();
  await openAccount.click();
  await page.mouse.click(380,120);
  await expect(openAccount).toBeFocused();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content","noindex, nofollow");
  const accountNav = page.getByRole("navigation", { name: "Account sections" });
  await page.getByRole("button", {name:"Open navigation"}).click();
  await accountNav.getByRole("link", { name: "Profile" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByRole("button", { name: "Edit profile" }).click();
  await page.getByLabel("Full name").fill("Dashboard Shopper Updated");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Dashboard Shopper Updated", { exact: true })).toBeVisible();

  await page.getByRole("button", {name:"Open navigation"}).click();
  await accountNav.getByRole("link", { name: "Addresses" }).click();
  await page.getByRole("button", { name: "Add address" }).click();
  const fillAddress = async (recipient: string, street: string) => {
    await page.getByLabel("Recipient name").fill(recipient);
    await page.getByLabel("Phone number").fill("01712345678");
    await page.getByLabel("Street address").fill(street);
    await page.getByLabel("Area").fill("Dhanmondi");
    await page.getByLabel("District").fill("Dhaka");
    await page.getByLabel("Postcode").fill("1209");
  };
  await fillAddress("Home Shopper", "12 Lake Road");
  await page.getByRole("dialog").getByRole("button", { name: "Add address" }).click();
  await expect(page.getByText("Address saved.")).toBeVisible();
  await page.screenshot({path:".cache/refined/success.png"});
  await page.getByRole("button", { name: "Add address" }).click();
  await fillAddress("Work Shopper", "20 Market Street");
  await page.getByRole("dialog").getByRole("button", { name: "Add address" }).click();
  await expect(page.getByText("Work Shopper")).toBeVisible();

  const workCard = page.locator(".addressCard").filter({ hasText: "Work Shopper" });
  await workCard.getByRole("button", { name: "Make default" }).click();
  await expect(workCard.getByText("DEFAULT")).toBeVisible();
  await expect(page.locator(".addressCard .defaultBadge")).toHaveCount(1);
  await workCard.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Street address").fill("21 Market Street");
  await page.getByRole("button", { name: "Save address" }).click();
  await expect(page.getByText(/21 Market Street/)).toBeVisible();
  const workCardUpdated = page.locator(".addressCard").filter({ hasText: "Work Shopper" });
  const deleteButton = workCardUpdated.getByRole("button", { name: "Delete" });
  let deletes = 0;
  await page.route("**/api/v1/addresses/*", async route => {
    if(route.request().method() !== "DELETE") return route.continue();
    deletes++;
    if(deletes===1) return route.fulfill({status:403,json:{error:{code:"FORBIDDEN",message:"Denied"}}});
    return route.continue();
  });
  await deleteButton.click();
  await expect(page.locator(".swal2-cancel")).toBeFocused();
  await page.screenshot({path:".cache/refined/confirmation.png"});
  await page.locator(".swal2-cancel").click();
  await expect(deleteButton).toBeFocused();
  expect(deletes).toBe(0);
  await deleteButton.click();
  await page.locator(".swal2-confirm").click();
  await expect(page.locator(".swal2-toast")).toContainText("Changes could not be saved");
  await expect(workCardUpdated).toBeVisible();
  await page.screenshot({path:".cache/refined/failure.png"});
  await deleteButton.click();
  await page.locator(".swal2-confirm").click();
  await expect(page.locator(".addressCard").filter({ hasText: "Home Shopper" }).getByText("DEFAULT")).toBeVisible();
  expect(deletes).toBe(2);
  await page.unroute("**/api/v1/addresses/*");
  const privateRows = await page.evaluate(async () => (await (await fetch("/api/v1/addresses")).json()).data as { id: string }[]);
  expect(privateRows).toHaveLength(1);
  const formerAddressId = privateRows[0]!.id;

  await page.getByRole("button", {name:"Open navigation"}).click();
  await accountNav.getByRole("link", { name: "Wishlist" }).click();
  await expect(page.getByRole("heading", { name: "Your wishlist" })).toBeVisible();
  await expect(page.getByText("Your wishlist is empty.")).toBeVisible();
  await page.goto("/account");
  await page.getByRole("button", {name:"Open navigation"}).click();
  await page.getByRole("navigation", { name: "Account sections" }).getByRole("link", { name: "Reviews" }).click();
  await expect(page).toHaveURL(/\/products$/);
  await page.goto("/account/orders");
  await expect(page.locator("h1")).toHaveText("Order history");
  await expect(page.getByText(/will appear here when it is available/i)).toBeVisible();

  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const state of ["overview", "profile", "addresses"] as const) {
      await page.goto(state === "overview" ? "/account" : "/account/" + state);
      if (state === "addresses") await expect(page.getByText("Home Shopper")).toBeVisible();
      else if (state === "profile") await expect(page.getByText("Dashboard Shopper Updated")).toBeVisible();
      else await expect(page.getByRole("heading", { name: "Hello, Dashboard" })).toBeVisible();
      const overflow = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        nodes: [...document.querySelectorAll("body *")].map((el) => ({ tag: el.tagName, cls: (el as HTMLElement).className, text: el.textContent?.slice(0, 30), right: Math.round(el.getBoundingClientRect().right), width: Math.round(el.getBoundingClientRect().width) })).filter((x) => x.right > innerWidth + 1).sort((a, b) => b.right - a.right).slice(0, 12),
      }));
      expect(overflow.scroll, JSON.stringify(overflow)).toBe(width);
      await page.screenshot({ path: ".cache/p03.1-screenshots/account-" + state + "-" + width + ".png", fullPage: true });
    }
  }

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login\?signedOut=1/);
  const secondEmail = "account-switch-" + randomUUID() + "@example.test";
  await page.goto("/register");
  await page.getByLabel("Full name").fill("Second Shopper");
  await page.getByLabel("Email address").fill(secondEmail);
  await page.getByRole("textbox", { name: "Password" }).fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Hello, Second" })).toBeVisible();
  await page.goto("/account/addresses");
  await expect(page.getByRole("heading", { name: "No addresses saved" })).toBeVisible();
  const denied = await page.evaluate(async (id) => {
    const response = await fetch("/api/v1/addresses/" + id, { method: "PATCH", headers: { "Content-Type": "application/json", "X-FreshNest": "1" }, body: JSON.stringify({ recipient: "Cross customer" }) });
    return response.status;
  }, formerAddressId);
  expect(denied).toBe(404);

  const apiPerformance = await page.evaluate(async () => {
    const metrics: { path: string; method: string; concurrency: number; requests: number; errors: number; p50Ms: number; p95Ms: number; throughputPerSec: number }[] = [];
    const addressBody = { recipient: "Load Test Shopper", phone: "01712345678", street: "12 Lake Road", area: "Dhanmondi", district: "Dhaka", postcode: "1209" };
    const percentile = (values: number[], p: number) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1] ?? 0;
    async function batch(path: string, method: string, concurrency: number, body?: unknown) {
      const times: number[] = [];
      let errors = 0;
      const responses: any[] = [];
      const started = performance.now();
      for (let offset = 0; offset < 20; offset += concurrency) {
        const group = await Promise.all(Array.from({ length: Math.min(concurrency, 20 - offset) }, async () => {
          const start = performance.now();
          try {
            const response = await fetch("/api/v1/" + path, {
              method,
              credentials: "same-origin",
              headers: method === "GET" ? {} : { "Content-Type": "application/json", "X-FreshNest": "1" },
              body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
            });
            const payload = await response.json();
            if (!response.ok) errors++;
            return { duration: performance.now() - start, payload, status: response.status };
          } catch (error) {
            errors++;
            return { duration: performance.now() - start, payload: null, status: 0 };
          }
        }));
        for (const response of group) { times.push(response.duration); responses.push(response); }
      }
      const elapsed = (performance.now() - started) / 1000;
      metrics.push({ path, method, concurrency, requests: times.length, errors, p50Ms: percentile(times, .5), p95Ms: percentile(times, .95), throughputPerSec: times.length / elapsed });
      return responses;
    }
    const created: string[] = [];
    for (const concurrency of [1, 5, 10]) {
      await batch("me", "GET", concurrency);
      await batch("addresses", "GET", concurrency);
      const createdRows = await batch("addresses", "POST", concurrency, addressBody);
      created.push(...createdRows.map((r) => r.payload?.data?.id).filter(Boolean));
    }
    for (const concurrency of [1, 5, 10]) {
      const ids = created.splice(0, 20);
      const times: number[] = [];
      let errors = 0;
      const levelStart = performance.now();
      for (let offset = 0; offset < ids.length; offset += concurrency) {
        const group = await Promise.all(ids.slice(offset, offset + concurrency).map(async (id) => {
          const requestStart = performance.now();
          const response = await fetch("/api/v1/addresses/" + id, { method: "DELETE", headers: { "Content-Type": "application/json", "X-FreshNest": "1" }, body: "{}" });
          await response.json();
          if (!response.ok) errors++;
          return performance.now() - requestStart;
        }));
        times.push(...group);
      }
      const elapsedMs = performance.now() - levelStart;
      metrics.push({ path: "addresses/:id", method: "DELETE", concurrency, requests: times.length, errors, p50Ms: percentile(times, .5), p95Ms: percentile(times, .95), throughputPerSec: elapsedMs ? times.length * 1000 / elapsedMs : 0 });
    }
    return metrics;
  });
  console.log("P03.1_API_PERFORMANCE", JSON.stringify({ environment: "local Vite/Express, Edge, isolated MongoDB 8.2.11 replica set", metrics: apiPerformance }));
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
  expect(failedRequests).toEqual([]);
  console.log("P03.1_BROWSER_ERRORS", JSON.stringify({ pageErrors, consoleErrors, failedRequests, expectedAuthAndOwnershipHttp: expectedHttpConsole.length }));
});

test("admin dashboard, redirects and pending login feedback", async ({
  page,
}) => {
  test.setTimeout(90000);
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/login(?:\?.*)?$/);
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
      if(width===390) await page.screenshot({path:".cache/refined/admin-drawer.png"});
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

test("category popover and public and private metadata across navigation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?utm_source=test&token=secret#featured");
  const canonical = page.locator("head link[rel=canonical]");
  await expect(canonical).toHaveCount(1);
  const origin = new URL((await canonical.getAttribute("href"))!).origin;
  await expect(canonical).toHaveAttribute("href", origin + "/");
  await page.evaluate(() => window.scrollTo(0, 0));
  const trigger = page.getByRole("button", { name: "All categories" });
  const panel = page.getByRole("navigation", { name: "Browse" });
  await trigger.click();
  const first = panel.locator(".categoryChoices a").first();
  await expect(first).toBeVisible();
  await page.screenshot({ path: ".cache/refined/categories1440.png" });
  await page.getByRole("searchbox").click();
  await expect(panel).toBeHidden();
  await trigger.click();
  const name = (await first.innerText()).trim();
  const link = await first.getAttribute("href");
  await first.click();
  await expect(page).toHaveTitle(name + " · FreshNest");
  await expect(canonical).toHaveAttribute("href", origin + link);
  await page.goto(link + "&utm_source=test&code=sensitive");
  await expect(canonical).toHaveAttribute("href", origin + link);
  await expect(page.locator(".catalogCard").first()).toBeVisible();
  await trigger.click();
  const allProducts = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === "/api/v1/products" && !url.search && response.ok();
  });
  await panel.getByText("View all products").click();
  await expect(page).toHaveURL(/\/products$/);
  const product = page.locator(".catalogCard").first();
  const productName = (await (await allProducts).json()).data[0].name;
  await expect(product.locator("h2")).toHaveText(productName);
  await product.locator("a").first().click();
  await expect(page).toHaveTitle(productName + " · FreshNest");
  await expect(page.locator("head title")).toHaveCount(1);
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
    "content",
    await page.title(),
  );
  await expect(canonical).toHaveAttribute(
    "href",
    origin + new URL(page.url()).pathname,
  );
  await page.getByRole("link", { name: "Sign in" }).first().click();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    "content",
    "noindex, nofollow",
  );
  await expect(canonical).toHaveCount(0);
  await page.goto("/unknown-page");
  await expect(page).toHaveTitle(/Page not found/);
  await expect(canonical).toHaveCount(0);
});

test("category loading, failure, retry and empty state", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", message => {
    if (message.type() === "error" && !/Failed to load resource: the server responded with a status of (401|503)/.test(message.text()))
      errors.push(message.text());
  });
  let empty = false;
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/v1/categories", async (route) => {
    await wait;
    return empty
      ? route.fulfill({ json: { data: [] } })
      : route.fulfill({ status: 503, json: { error: { message: "Offline" } } });
  });
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto("/");
  await page.getByRole("button", { name: "All categories" }).click();
  const panel = page.getByRole("navigation", { name: "Browse" });
  await expect(panel.getByRole("status")).toBeVisible();
  release();
  await expect(panel.getByText("Categories unavailable.")).toBeVisible();
  empty = true;
  await panel.getByRole("button", { name: /retry|try again/i }).click();
  await expect(panel.getByText("No categories available.")).toBeVisible();
  await panel.getByText("View all products").click();
  await expect(page).toHaveURL(/\/products$/);
  expect(errors).toEqual([]);
});

test("P03.2B support, private notifications, account isolation and responsive states", async ({ browser }) => {
  test.setTimeout(180000);
  const widths = [320, 360, 390, 430, 768, 1024, 1280, 1440];
  const screenshots: string[] = [];
  const browserErrors: string[] = [];
  const failedRequests: string[] = [];
  mkdirSync(".cache/support", { recursive: true });
  const customer = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const admin = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  for (const p of [customer, admin]) {
    p.on("pageerror", (error) => browserErrors.push(error.message));
    p.on("console", (message) => {
      if (message.type() === "error" && !/Failed to load resource: the server responded with a status of 401 \(Unauthorized\)/.test(message.text()))
        browserErrors.push(message.text());
    });
    p.on("requestfailed", (request) => { if (request.failure()?.errorText !== "net::ERR_ABORTED") failedRequests.push(request.url()); });
    await p.addInitScript(() => {
      const values: number[] = [];
      new PerformanceObserver((list) => { for (const entry of list.getEntries()) values.push(entry.startTime); }).observe({ type: "largest-contentful-paint", buffered: true });
      (window as any).__supportLcp = values;
    });
  }
  const capture = async (p: typeof customer, name: string, width: number) => {
    await p.setViewportSize({ width, height: 900 });
    await p.evaluate(() => document.fonts.ready);
    const actual = await p.evaluate(() => document.documentElement.scrollWidth);
    expect(actual, `${name} horizontal overflow at ${width}px`).toBe(width);
    const path = `.cache/support/${name}-${width}.png`;
    await p.screenshot({ path, fullPage: true });
    screenshots.push(path);
  };
  const measurePage = async (p: typeof customer) => p.evaluate(() => ({
    loadEventMs: performance.getEntriesByType("navigation")[0]?.loadEventEnd ?? 0,
    lcpMs: (window as any).__supportLcp?.at(-1) ?? 0,
  }));

  try {
    await customer.goto("/login");
    await customer.getByLabel("Email address").fill("customer@freshnest.test");
    await customer.getByLabel("Password", { exact: true }).fill(password);
    await customer.getByRole("button", { name: "Sign in" }).click();
    await expect(customer).toHaveURL(/\/account$/);
    await customer.goto("/account/support");
    await expect(customer.getByRole("heading", { name: "Customer support", level: 1 })).toBeVisible();
    await expect(customer.getByText("Connected")).toBeVisible();
    const customerCold = await measurePage(customer);
    await customer.reload();
    await expect(customer.getByRole("heading", { name: "Customer support", level: 1 })).toBeVisible();
    const customerWarm = await measurePage(customer);
    for (const width of widths) await capture(customer, "customer-empty", width);
    await customer.getByRole("button", { name: "Start a conversation" }).first().click();
    await expect(customer.getByLabel("Your message")).toBeVisible();
    await customer.getByLabel("Your message").fill("Need help with an item.");
    await customer.getByRole("button", { name: "Send message" }).click();
    await expect(customer.getByText("Need help with an item.", { exact: true })).toBeVisible();
    for (const width of widths) await capture(customer, "customer-active", width);

    await admin.goto("/login");
    await admin.getByLabel("Email address").fill("admin@freshnest.test");
    await admin.getByLabel("Password", { exact: true }).fill(password);
    await admin.getByRole("button", { name: "Sign in" }).click();
    await expect(admin).toHaveURL(/\/admin$/);
    await admin.goto("/admin/support");
    await expect(admin.getByRole("heading", { name: "Customer support", level: 1 })).toBeVisible();
    await expect(admin.getByRole("button", { name: /Waiting customer/ })).toBeVisible();
    await expect(admin.getByText("Need help with an item.", { exact: true })).toHaveCount(0);
    await admin.getByRole("button", { name: /Waiting customer/ }).click();
    for (const width of widths) await capture(admin, "admin-unassigned", width);
    await admin.getByRole("button", { name: "Claim conversation" }).click();
    await expect(admin.getByText("Need help with an item.", { exact: true })).toBeVisible();
    const serverAddress = backend.server.address();
    if (!serverAddress || typeof serverAddress === "string") throw Error("No isolated support backend");
    const apiBase = `http://127.0.0.1:${serverAddress.port}/api/v1`;
    const sessions = await admin.context().cookies("http://localhost:5174");
    const adminCookie = sessions.find((cookie) => cookie.name === "session")?.value;
    if (!adminCookie) throw Error("Admin browser session cookie missing");
    const latestConversation = await Conversation.findOne({ agent: await User.findOne({ email: "admin@freshnest.test" }).then((u) => u?._id) }).sort({ updatedAt: -1 }).orFail();
    const conversationId = latestConversation.id;
    const customerId = await User.findOne({ email: "customer@freshnest.test" }).then((user) => user!.id);
    await expect.poll(() => liveSupportSockets(customerId)).toBe(1);
    await admin.getByLabel("Reply to customer").fill("A support teammate has your message.");
    const realtimeStarted = performance.now();
    await admin.getByRole("button", { name: "Send reply" }).click();
    await expect(admin.getByText("A support teammate has your message.", { exact: true })).toBeVisible();
    await expect(customer.getByText("A support teammate has your message.", { exact: true })).toBeVisible();
    const messageDeliveryMs = performance.now() - realtimeStarted;
    await expect(customer.getByRole("status").filter({ hasText: "New support message" })).toBeVisible();
    const notificationDeliveryMs = performance.now() - realtimeStarted;
    for (const width of widths) await capture(admin, "admin-assigned", width);

    await customer.goto("/account/support");
    await expect(customer.getByRole("button", { name: /Support conversation/ })).toBeVisible();
    await customer.getByRole("button", { name: /Support conversation/ }).click();
    await expect(customer.getByText("A support teammate has your message.", { exact: true })).toBeVisible();
    await customer.goto("/account/notifications");
    await expect(customer.getByRole("heading", { name: "Notifications", level: 1 })).toBeVisible();
    await expect(customer.getByText("Support joined your conversation")).toBeVisible();
    for (const width of widths) await capture(customer, "customer-notifications", width);

    await admin.goto("/admin/notifications");
    await expect(admin.getByRole("heading", { name: "Notifications", level: 1 })).toBeVisible();
    await expect(admin.getByText("New support request")).toBeVisible();
    for (const width of widths) await capture(admin, "admin-notifications", width);

    await customer.goto("/account/support");
    await customer.getByRole("button", { name: /Support conversation/ }).click();
    await expect(customer.getByText("A support teammate has your message.", { exact: true })).toBeVisible();
    await admin.goto("/admin/support");
    await admin.getByRole("tab", { name: "My conversations" }).click();
    await admin.locator(".supportConversation").first().click();
    await expect(admin.getByText("A support teammate has your message.", { exact: true })).toBeVisible();

    const delivery = backend.sockets.deliverPrivate.bind(backend.sockets);
    const droppedWhileConnected: string[] = [];
    backend.sockets.deliverPrivate = async (userId, event, payload) => {
      if (userId === customerId && ["message:created", "notification:created"].includes(event)) {
        droppedWhileConnected.push(event);
        return;
      }
      await delivery(userId, event, payload);
    };
    const connectedRecoveryStarted = performance.now();
    try {
      await admin.getByLabel("Reply to customer").fill("Saved update after a missed socket event.");
      await admin.getByRole("button", { name: "Send reply" }).click();
      await expect(admin.getByText("Saved update after a missed socket event.", { exact: true })).toBeVisible();
      await expect(customer.getByText("Connected")).toBeVisible();
      await expect(customer.getByText("Saved update after a missed socket event.", { exact: true })).toBeVisible({ timeout: 20_000 });
      expect([...droppedWhileConnected].sort()).toEqual(["message:created", "notification:created"]);
      expect(liveSupportSockets(customerId)).toBe(1);
    } finally {
      backend.sockets.deliverPrivate = delivery;
    }
    const connectedRecoveryMs = performance.now() - connectedRecoveryStarted;

    const customerSocket = [...backend.io.sockets.sockets.values()].find((socket) => socket.connected && socket.data.user?.id === customerId);
    if (!customerSocket) throw Error("Connected customer support socket missing before reconnect test");
    let holdNextCustomerHandshake = false;
    let reconnectHandshakeWasBlocked = false;
    let releaseReconnectHandshake!: () => void;
    const reconnectGate = new Promise<void>((resolve) => { releaseReconnectHandshake = resolve; });
    backend.io.use((socket, next) => {
      if (holdNextCustomerHandshake && socket.data.user?.id === customerId) {
        holdNextCustomerHandshake = false;
        reconnectHandshakeWasBlocked = true;
        void reconnectGate.then(() => next());
      } else next();
    });
    const reconnectStarted = performance.now();
    holdNextCustomerHandshake = true;
    const customerDisconnected = once(customerSocket, "disconnect");
    customerSocket.conn.close();
    await customerDisconnected;
    try {
      await expect.poll(() => reconnectHandshakeWasBlocked).toBe(true);
      await expect.poll(() => liveSupportSockets(customerId)).toBe(0);
      await admin.getByLabel("Reply to customer").fill("Recovered after reconnect.");
      await admin.getByRole("button", { name: "Send reply" }).click();
      await expect(admin.getByText("Recovered after reconnect.", { exact: true })).toBeVisible();
      expect(liveSupportSockets(customerId)).toBe(0);
      releaseReconnectHandshake();
      await expect(customer.getByText("Connected")).toBeVisible({ timeout: 15_000 });
      const reconnectedMs = performance.now() - reconnectStarted;
      await expect(customer.getByText("Recovered after reconnect.", { exact: true })).toBeVisible({ timeout: 15_000 });
      expect(liveSupportSockets(customerId)).toBeGreaterThan(0);
      console.log("P03.2B_REALTIME", JSON.stringify({ environment: "local isolated MongoDB 8.2.11 replica set; Node 24; Chromium; localhost Vite/Express", normalMessageClickToVisibleMs: messageDeliveryMs, normalNotificationClickToVisibleMs: notificationDeliveryMs, connectedMissedEventRestRecoveryMs: connectedRecoveryMs, reconnectAndSyncMs: performance.now() - reconnectStarted, reconnectToConnectedMs: reconnectedMs, forcedDroppedEventsWhileConnected: droppedWhileConnected.length, missedMessageWasPersistedWithoutConnectedRecipient: true, recipientSocketConnectedAfterReconnect: liveSupportSockets(customerId) > 0 }));
    } finally {
      releaseReconnectHandshake();
    }
    await admin.getByRole("button", { name: "Close conversation" }).click();
    await admin.getByRole("tab", { name: "Closed" }).click();
    await admin.locator(".supportConversation").first().click();
    await expect(admin.getByText("This conversation is closed.")).toBeVisible();
    for (const width of widths) await capture(admin, "admin-closed", width);

    await customer.goto("/account/support");
    await customer.getByRole("button", { name: /Previous conversation/ }).click();
    await expect(customer.getByText("This conversation is closed.")).toBeVisible();
    for (const width of widths) await capture(customer, "customer-closed", width);

    const perfCustomerEmail = `support-perf-${randomUUID()}@example.test`;
    const mutationHeaders = { Origin: "http://localhost:5174", "X-FreshNest": "1", "Content-Type": "application/json" };
    const registeredPerfCustomer = await fetch(`${apiBase}/auth/register`, { method: "POST", headers: mutationHeaders, body: JSON.stringify({ name: "Support Performance Sample", email: perfCustomerEmail, password: randomUUID() }) });
    if (registeredPerfCustomer.status !== 201) throw Error(`Synthetic support API customer registration failed (${registeredPerfCustomer.status})`);
    const perfCustomerCookie = registeredPerfCustomer.headers.get("set-cookie")?.split(";")[0];
    if (!perfCustomerCookie) throw Error("Synthetic support API customer session missing");
    const perfConversationResponse = await fetch(`${apiBase}/support/conversations`, { method: "POST", headers: { ...mutationHeaders, Cookie: perfCustomerCookie }, body: "{}" });
    if (!perfConversationResponse.ok) throw Error(`Synthetic support conversation start failed (${perfConversationResponse.status})`);
    const perfConversation = (await perfConversationResponse.json() as { data: { id: string } }).data;
    const perfClaim = await fetch(`${apiBase}/support/conversations/${perfConversation.id}`, { method: "PATCH", headers: { ...mutationHeaders, Cookie: `session=${adminCookie}` }, body: JSON.stringify({ action: "claim" }) });
    if (!perfClaim.ok) throw Error(`Synthetic support conversation claim failed (${perfClaim.status})`);
    const messageWritePerf: Array<Record<string, unknown>> = [];
    for (const concurrency of [1, 5, 10]) {
      const durations: number[] = [];
      let next = 0, errors = 0;
      const sampleCount = 12;
      const started = performance.now();
      await Promise.all(Array.from({ length: concurrency }, async () => {
        while (next < sampleCount) {
          const sample = next++;
          const at = performance.now();
          try {
            const response = await fetch(`${apiBase}/support/conversations/${perfConversation.id}/messages`, {
              method: "POST",
              headers: { ...mutationHeaders, Cookie: `session=${adminCookie}` },
              body: JSON.stringify({ body: `Isolated message latency sample ${concurrency}-${sample}`, clientMessageId: randomUUID() }),
            });
            if (!response.ok) errors++;
            await response.arrayBuffer();
          } catch { errors++; }
          durations.push(performance.now() - at);
        }
      }));
      const elapsed = performance.now() - started;
      const sorted = [...durations].sort((a, b) => a - b);
      messageWritePerf.push({ path: "support/conversations/:id/messages POST", concurrency, sampleCount, errors, errorRatePct: errors / sampleCount * 100, avgMs: durations.reduce((sum, value) => sum + value, 0) / sampleCount, p50Ms: sorted[Math.ceil(sampleCount * 0.5) - 1], p95Ms: sorted[Math.ceil(sampleCount * 0.95) - 1], throughputPerSec: sampleCount / (elapsed / 1000) });
    }
    console.log("P03.2B_MESSAGE_WRITE_API", JSON.stringify({ environment: "local isolated MongoDB 8.2.11 replica set; localhost Express; synthetic customer with no connected browser", metrics: messageWritePerf }));

    const perf: Array<Record<string, unknown>> = [];
    const requests = [
      "support/conversations?view=mine",
      `support/conversations/${conversationId}/messages`,
      "support/notifications",
      "support/unread-counts",
    ];
    for (const concurrency of [1, 5, 10]) for (const path of requests) {
      const samples: number[] = [];
      let errors = 0, next = 0;
      const total = 12;
      const started = performance.now();
      await Promise.all(Array.from({ length: concurrency }, async () => {
        while (next < total) {
          next++;
          const at = performance.now();
          try {
            const response = await fetch(`${apiBase}/${path}`, { headers: { Cookie: `session=${adminCookie}` } });
            if (!response.ok) errors++;
            await response.arrayBuffer();
          } catch { errors++; }
          samples.push(performance.now() - at);
        }
      }));
      const elapsed = performance.now() - started;
      const sorted = [...samples].sort((a, b) => a - b);
      perf.push({ path, concurrency, sampleCount: total, errors, errorRatePct: errors / total * 100, avgMs: samples.reduce((sum, value) => sum + value, 0) / samples.length, p50Ms: sorted[Math.ceil(sorted.length * 0.5) - 1], p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1], p99Ms: sorted[Math.ceil(sorted.length * 0.99) - 1], throughputPerSec: total / (elapsed / 1000) });
    }
    await expect(admin.getByRole("link", { name: "Customer support" })).toBeVisible();
    expect(browserErrors).toEqual([]);
    expect(failedRequests).toEqual([]);
    console.log("P03.2B_BROWSER", JSON.stringify({ environment: "Node 24, Playwright Chromium channel, local Vite/Express, isolated MongoDB 8.2.11 replica set", widths, customerCold, customerWarm, supportApi: perf, consoleErrors: browserErrors.length, failedRequests: failedRequests.length, screenshots }));

    await customer.getByRole("button", { name: "Sign out" }).first().click();
    await expect(customer).toHaveURL(/\/login\?signedOut=1/);
    await customer.goto("/register");
    const secondEmail = `support-switch-${randomUUID()}@example.test`;
    await customer.getByLabel("Full name").fill("Second Support Customer");
    await customer.getByLabel("Email address").fill(secondEmail);
    await customer.getByLabel("Password", { exact: true }).fill(password);
    await customer.getByRole("button", { name: "Create account" }).click();
    await expect(customer).toHaveURL(/\/account$/);
    await customer.goto("/account/support");
    await expect(customer.getByText("No conversations yet.")).toBeVisible();
    await expect(customer.getByText("Need help with an item.", { exact: true })).toHaveCount(0);
  } finally {
    await customer.close();
    await admin.close();
  }
});

test("P03.2A security, password checks, confirmation, reauthentication and Google-only", async ({
  page,
}) => {
  test.setTimeout(120000);
  const failures: string[] = [];
  page.on("pageerror", (e) => failures.push(e.name));
  page.on("console", (m) => {
    if (
      m.type() === "error" &&
      !/Failed to load resource: the server responded with a status of (400|401|429|503)/.test(
        m.text(),
      )
    )
      failures.push(m.type());
  });
  page.on("requestfailed", (r) => {
    if (r.failure()?.errorText !== "net::ERR_ABORTED")
      failures.push(new URL(r.url()).pathname);
  });
  const origin = "http://localhost:5174";
  const email = randomUUID() + "@example.test";
  const headers = { Origin: origin, "X-FreshNest": "1" };
  const registration = await page.request.post("/api/v1/auth/register", {
    headers,
    data: { email, password, name: "Security Shopper" },
  });
  expect(registration.status()).toBe(201);
  const shot = (name: string) =>
    page.screenshot({
      path: ".cache/security-ui/" + name + ".png",
      fullPage: true,
    });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/account");
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.screenshot({ path: ".cache/security-ui/drawer.png" });
  await page.getByRole("link", { name: "Account security" }).click();
  await expect(page).toHaveTitle(/Account security/);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    "content",
    "noindex, nofollow",
  );
  const current = page.locator("input[name=currentPassword]"),
    replacement = page.locator("input[name=newPassword]"),
    repeat = page.locator("input[name=confirmation]");
  const submit = page.getByRole("button", {
    name: "Change password",
    exact: true,
  });
  await expect(current).toBeVisible();
  for (const [width, height] of [
    [320, 740],
    [360, 800],
    [390, 844],
    [430, 932],
    [768, 1024],
    [1024, 768],
    [1280, 800],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height });
    await current.focus();
    await page.keyboard.press("Tab");
    const show = page.getByRole("button", { name: "Show current password" });
    await expect(show).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(current).toHaveAttribute("type", "text");
    if (width === 390) await shot("visibility");
    await page.keyboard.press("Enter");
    await expect(current).toHaveAttribute("type", "password");
    await expect(submit).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    await shot(String(width));
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await submit.click();
  await expect(current).toHaveAttribute("aria-invalid", "true");
  await shot("validation");
  const newer = randomUUID();
  const fill = async (old: string) => {
    await current.fill(old);
    await replacement.fill(newer);
    await repeat.fill(newer);
  };
  await fill(password);
  await repeat.fill(randomUUID());
  await submit.click();
  await expect(page.getByText("Passwords do not match.")).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(current).toHaveValue("");
  let changes = 0;
  page.on("request", (r) => {
    if (r.url().endsWith("/auth/password/change")) changes++;
  });
  await fill(password);
  await submit.click();
  await expect(page.locator(".swal2-cancel")).toBeFocused();
  await shot("confirm");
  await page.keyboard.press("Escape");
  await expect(submit).toBeEnabled();
  expect(changes).toBe(0);
  await shot("cancel");
  const confirm = async () => {
    await submit.click();
    await page.locator(".swal2-confirm").click();
  };
  await fill(randomUUID());
  await confirm();
  await expect(page.getByText("Current password is incorrect.")).toBeVisible();
  await shot("incorrect");
  await fill(password);
  for (const status of [429, 503]) {
    await page.route(
      "**/auth/password/change",
      (r) =>
        r.fulfill({
          status,
          json: { error: { code: "ERROR", message: "Failure" } },
        }),
      { times: 1 },
    );
    await confirm();
    await expect(page.locator(".securityArea [role=alert]")).toContainText(
      status === 429 ? "Too many" : "Could not confirm",
    );
  }
  await confirm();
  await expect(
    page.getByRole("button", { name: /Changing password/ }),
  ).toBeDisabled();
  await expect(page).toHaveURL(/\/login$/, { timeout: 15000 });
  await expect(page.getByText(/Password changed\. Sign in/)).toBeVisible();
  await expect(current).toHaveCount(0);
  await shot("success");
  expect((await page.request.get("/api/v1/me")).status()).toBe(401);
  const login = (value: string) =>
    page.request.post("/api/v1/auth/login", {
      headers,
      data: { email, password: value },
    });
  expect((await login(password)).status()).toBe(401);
  expect((await login(newer)).status()).toBe(200);
  // A real session on a disposable account with the Google-only credential shape.
  await User.updateOne(
    { email },
    { $set: { googleSub: randomUUID() }, $unset: { passwordHash: 1 } },
  );
  await page.goto("/account/security");
  await expect(page.getByText(/Google manages/)).toBeVisible();
  await expect(current).toHaveCount(0);
  await shot("google");
  await User.updateOne(
    { email },
    {
      $set: {
        passwordHash: await (await import("bcrypt")).default.hash(newer, 12),
      },
    },
  );
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Password and Google" }),
  ).toBeVisible();
  await fill(newer);
  await replacement.fill(password);
  await repeat.fill(password);
  await page.request.post("/api/v1/auth/logout", { headers, data: {} });
  // Session revocation is now propagated through the authenticated support
  // socket, so the account shell must leave immediately instead of waiting
  // for a protected mutation to discover the revoked session.
  expect((await page.request.get("/api/v1/me")).status()).toBe(401);
  await expect(page).toHaveURL(/\/login(?:\?.*)?$/);
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  expect(failures).toEqual([]);
});
