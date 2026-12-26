import { it, expect, beforeAll, afterAll } from "vitest";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import mongoose from "mongoose";
import { connect, deductStock } from "../src/db.js";
import { seedDevelopment } from "../src/fixtures.js";
import { User, Product, Category, InventoryMovement } from "../src/models.js";
import { products } from "@freshnest/shared";
import { randomUUID } from "node:crypto";
let db: MongoMemoryReplSet;
beforeAll(async () => {
  db = await MongoMemoryReplSet.create({
    binary: { version: "8.2.11" },
    replSet: { count: 1 },
  });
  await connect(db.getUri("freshnest_test"));
});
afterAll(async () => {
  await mongoose.disconnect();
  await db?.stop();
});
it("seeds twice and atomically sells only the last available pack", async () => {
  const password = randomUUID();
  await seedDevelopment(password);
  const productId = products[0].id;
  await Product.updateOne({ _id: productId }, { $set: { stock: 1 } });
  await seedDevelopment(password);
  expect(await Category.countDocuments()).toBe(6);
  expect(await Product.countDocuments()).toBe(products.length);
  expect(await User.countDocuments()).toBe(2);
  const actorId = (await User.findOne().orFail()).id;
  const sell = () =>
    mongoose.connection.transaction((session) =>
      deductStock(session, {
        productId,
        actorId,
        quantity: 1,
        orderId: new mongoose.Types.ObjectId().toString(),
      }),
    );
  expect((await Promise.all([sell(), sell()])).filter(Boolean)).toHaveLength(1);
  expect((await Product.findById(productId).orFail()).stock).toBe(0);
  expect(await InventoryMovement.countDocuments()).toBe(1);
});
import { config, issueToken, principal } from "../src/security.js";
import { createApp } from "../src/app.js";
import request from "supertest";
it("serves health and checks current account role and session version", async () => {
  const c = config.parse({
    NODE_ENV: "test",
    CLIENT_ORIGIN: "http://localhost:5173",
    MONGODB_URI: db.getUri(),
    PORT: 4000,
    JWT_SECRET: randomUUID(),
  });
  const { app } = createApp(c);
  await request(app)
    .get("/api/v1/health")
    .expect(200, { data: { status: "ok" } });
  const account = await User.create({
    email: "test@example.test",
    name: "Test",
    passwordHash: "$2b$12$" + "a".repeat(53),
  });
  try {
    const token = issueToken(c, account.id, 0);
    expect(await principal(c, token)).toEqual({
      id: account.id,
      role: "customer",
    });
    await User.updateOne({ _id: account._id }, { role: "admin" });
    expect((await principal(c, token))?.role).toBe("admin");
    await User.updateOne({ _id: account._id }, { $inc: { sessionVersion: 1 } });
    expect(await principal(c, token)).toBeNull();
  } finally {
    await account.deleteOne();
  }
});
it("validates the planner HTTP contract against current MongoDB stock and prices", async () => {
  await seedDevelopment(randomUUID());
  const origin = "http://localhost:5173";
  const { app } = createApp(
    config.parse({
      NODE_ENV: "test",
      CLIENT_ORIGIN: origin,
      MONGODB_URI: db.getUri(),
      PORT: 4000,
      JWT_SECRET: randomUUID(),
    }),
  );
  const path = "/api/v1/basket/recommendations";
  const post = (query: string, body: unknown) =>
    request(app)
      .post(path + query)
      .set("Origin", origin)
      .set("X-FreshNest", "1")
      .send(body as object);
  const input = { budget: 1500, diet: [], items: [] };
  const line = { productId: products[2].id, quantity: 2 };
  await request(app).get("/api/v1/basket/options").expect(200);
  await request(app).post(path).send(input).expect(403);
  await post("?days=0", input).expect(400);
  await post("?household=21", input).expect(400);
  await post("", { ...input, items: [line, line] }).expect(400);
  await post("", { ...input, items: [{ ...line, price: 0 }] }).expect(400);
  await post("", {
    ...input,
    items: [{ ...line, productId: products[8].id }],
  }).expect(409);
  const payload = { ...input, items: [line] };
  await Product.updateOne(
    { _id: line.productId },
    { $set: { price: 66, discount: 6 } },
  );
  const result = await post("?mode=check", payload).expect(200);
  expect(result.body.data).toMatchObject({
    total: 120,
    remainingBudget: 1380,
    items: [{ ...line, unitPrice: 60 }],
  });
  await Product.updateOne({ _id: line.productId }, { $set: { stock: 1 } });
  await post("?mode=check", payload).expect(409);
  await Category.updateOne(
    { _id: products[2].categoryId },
    { $set: { active: false } },
  );
  const { body } = await post("?days=7&household=2", input).expect(200);
  expect(
    body.data.items.some((i: typeof line) => i.productId === line.productId),
  ).toBe(false);
});
