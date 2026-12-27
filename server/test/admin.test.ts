import { it, expect, beforeAll, afterAll } from "vitest";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { isolatedDatabase, stopIsolatedDatabase } from "./isolated.js";
import { place } from "./order-fixtures.js";
import { summarize } from "../src/modules/admin/summary.js";
import { seedDevelopment } from "../src/fixtures.js";
import { User, Session, Product } from "../src/models.js";
import { createApp } from "../src/app.js";
import { issueToken, type Config } from "../src/security.js";
import { products } from "@freshnest/shared";
let db: Awaited<ReturnType<typeof isolatedDatabase>>;
beforeAll(async () => {
  db = await isolatedDatabase("test");
});
afterAll(async () => {
  await stopIsolatedDatabase(db);
});
const c: Config = {
  NODE_ENV: "test",
  CLIENT_ORIGIN: "http://localhost:5174",
  MONGODB_URI: "mongodb://127.0.0.1/freshnest_test_test",
  PORT: 4000,
  JWT_SECRET: randomUUID(),
};
const { app } = createApp(c);
const get = (token = "", query = "") =>
  request(app)
    .get("/api/v1/admin/summary" + query)
    .set("Cookie", "session=" + token);
it("handles a store with no orders or inventory", async () => {
  const empty = await summarize(7, new Date("2020-02-01T12:00:00Z"));
  expect(empty).toMatchObject({
    orders: 0,
    revenue: 0,
    gross: 0,
    recent: [],
    top: [],
    previous: null,
  });
  expect(empty.daily).toHaveLength(7);
  expect(empty.products).toBe(0);
});
it("denies anonymous, invalid, non-admin, revoked and expired sessions and rejects invalid ranges", async () => {
  await seedDevelopment(randomUUID());
  const customer = await User.findOne({ role: "customer" }).orFail();
  const admin = await User.findOne({ role: "admin" }).orFail();
  const token = await issueToken(c, admin.id, 0);
  await get().expect(401);
  await get("malformed").expect(401);
  await get(await issueToken(c, customer.id, 0)).expect(403);
  for (const query of [
    "?days=31",
    "?days=36500",
    "?days=7&days=30",
    "?start=tomorrow",
    "?days=-1",
  ])
    await get(token, query).expect(400);
  await Product.updateOne({ _id: products[0].id }, { $set: { stock: 5 } });
  await Product.updateOne(
    { _id: products[1].id },
    { $set: { stock: 1, active: false } },
  );
  const { body } = await get(token)
    .expect("Cache-Control", /no-store/)
    .expect(200);
  expect(body.data).toMatchObject({
    days: 30,
    customers: 1,
    products: 9,
    active: 8,
    lowStockCount: 1,
    outOfStock: 1,
    available: products.slice(2).reduce((s, p) => s + p.stock, 5),
  });
  await Session.updateOne({ user: admin.id }, { expiresAt: new Date(0) });
  await get(token).expect(401);
  const other = await issueToken(c, admin.id, 0);
  await request(app)
    .post("/api/v1/auth/logout")
    .set("Cookie", "session=" + other)
    .set("Origin", c.CLIENT_ORIGIN)
    .set("X-FreshNest", "1")
    .send({})
    .expect(200);
  await get(other).expect(401);
});
it("uses Dhaka boundaries and counts only fully verified orders once", async () => {
  const now = new Date("2026-06-08T17:59:59.999Z");
  const start = new Date("2026-06-01T18:00:00Z");
  for (const t of [start.getTime() - 1, now.getTime() + 1])
    await (await place(new Date(t), "delivered")).pay();
  const online = await place(start, "confirmed", 2);
  await online.pay();
  await online.pay();
  await online.pay("failed");
  const cash = await place(now, "delivered", 4, 1, "cod");
  await cash.pay();
  const other = new Date("2026-06-05T00:00:00Z");
  const missing = await place(other, "delivered", 1, 0, "cod");
  const unpaid = await place(other, "pending");
  await unpaid.pay();
  const cancel = await place(other, "cancelled");
  await cancel.pay();
  const early = await place(other, "shipped", 1, 0, "cod");
  await early.pay();
  const failed = await place(other, "delivered");
  await failed.pay("failed");
  await failed.pay("pending");
  const bad = await place(other, "delivered");
  await bad.pay("paid", false);
  await bad.pay("paid", true, 1);
  const refunded = await place(other, "delivered");
  await refunded.pay("refunded");
  await refunded.pay();
  const d = await summarize(7, now);
  expect(d.orders).toBe(9);
  expect(d.previous).toBeNull();
  expect(d.revenue).toBe(online.total + cash.total);
  expect(d.gross).toBe(d.revenue + 6 * missing.total);
  expect(d.daily[0]).toMatchObject({
    date: "2026-06-02",
    revenue: online.total,
  });
  expect(d.daily.at(-1)).toMatchObject({
    date: "2026-06-08",
    revenue: cash.total,
  });
  expect(d.daily.reduce((s, x) => s + x.gross, 0)).toBe(d.gross);
  expect(Object.values(d.statuses).reduce((a, b) => a + b)).toBe(d.orders);
  expect(d.statuses.cancelled).toBe(1);
  expect(d.recent).toHaveLength(5);
  expect(d.recent[0]).toMatchObject({ id: cash.id, settled: true });
  expect(d.top).toEqual([
    { id: products[1].id, name: products[1].name, units: 4 },
    { id: products[0].id, name: products[0].name, units: 2 },
  ]);
  await (await place(new Date("2026-05-31T00:00:00Z"), "confirmed")).pay();
  const compared = await summarize(7, now);
  expect(compared.previous).toEqual({ orders: 2, revenue: 840 });
  expect(compared.revenue).toBe(d.revenue);
  expect(JSON.stringify(d)).not.toMatch(
    /recipient|passwordHash|transactionId|validationId|phone/,
  );
});
