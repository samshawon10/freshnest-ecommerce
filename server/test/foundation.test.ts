import { it, expect } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { products, transfer, product } from "@freshnest/shared";
import { Product, Order, Review } from "../src/models.js";
import { createApp } from "../src/app.js";
import { config, cookieOptions, principal } from "../src/security.js";
const origin = "https://freshnest.test";
const c = config.parse({
  NODE_ENV: "production",
  CLIENT_ORIGIN: origin,
  PORT: 4000,
  MONGODB_URI: "mongodb://localhost/test",
  JWT_SECRET: randomUUID(),
});
const { app } = createApp(c);
it("rejects insecure production settings and unsigned credentials", async () => {
  expect(
    config.safeParse({ ...c, CLIENT_ORIGIN: "http://localhost" }).success,
  ).toBe(false);
  expect(cookieOptions(c)).toMatchObject({
    secure: true,
    httpOnly: true,
    sameSite: "lax",
  });
  expect(await principal(c, "bad")).toBeNull();
});
it("guards writes before routing", async () => {
  await request(app).post("/api/v1/test").send({}).expect(403);
  await request(app)
    .post("/api/v1/test")
    .set("Origin", origin)
    .set("X-FreshNest", "1")
    .send({ name: { $ne: null } })
    .expect(400);
  const result = await request(app)
    .get("/api/v1/test")
    .set("Origin", origin)
    .expect(404);
  expect(result.body.error.code).toBe("NOT_FOUND");
  expect(result.headers["x-content-type-options"]).toBe("nosniff");
  expect(result.headers["access-control-allow-origin"]).toBe(origin);
});
it("rejects duplicate lines, price injection and fractional quantities", () => {
  const item = { productId: products[0].id, quantity: 1 };
  for (const items of [
    [item, item],
    [{ ...item, price: 1 }],
    [{ ...item, quantity: 1.5 }],
    [],
  ])
    expect(transfer.safeParse({ requestId: randomUUID(), items }).success).toBe(
      false,
    );
});
it("checks storage invariants", async () => {
  const { id, categoryId, ...p } = products[0];
  for (const data of products) {
    const { id, ...dto } = data;
    product.parse(dto);
  }
  const valid = { ...p, category: categoryId };
  await new Product(valid).validate();
  for (const fields of [
    { unit: "lb" },
    { stock: -1 },
    { price: 1.1 },
    { discount: p.price },
  ])
    await expect(
      new Product({ ...valid, ...fields }).validate(),
    ).rejects.toThrow();
  await expect(new Review({ rating: 6 }).validate()).rejects.toMatchObject({
    errors: { rating: expect.anything() },
  });
  await expect(
    new Order({ items: [], total: 1 }).validate(),
  ).rejects.toMatchObject({ errors: { total: expect.anything() } });
});
