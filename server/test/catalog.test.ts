import { afterAll, beforeAll, expect, it } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { isolatedDatabase, stopIsolatedDatabase } from "./isolated.js";
import { createApp } from "../src/app.js";
import { config, issueToken } from "../src/security.js";
import {
  Category,
  Order,
  Product,
  Review,
  User,
  Wishlist,
} from "../src/models.js";

const origin = "http://localhost:5173";
const c = config.parse({
  NODE_ENV: "test",
  MONGODB_URI: "mongodb://127.0.0.1/freshnest_test_test",
  PORT: 4000,
  CLIENT_ORIGIN: origin,
  JWT_SECRET: randomUUID(),
});
const app = createApp(c).app;
let db: Awaited<ReturnType<typeof isolatedDatabase>>;
beforeAll(async () => {
  db = await isolatedDatabase("test");
});
afterAll(async () => {
  await stopIsolatedDatabase(db);
});
const key = (
  method: "put" | "post" | "delete",
  path: string,
  token?: string,
) => {
  let req = request(app)
    [method]("/api/v1/" + path)
    .set("Origin", origin)
    .set("X-FreshNest", "1")
    .set("Content-Type", "application/json");
  if (token) req = req.set("Cookie", "session=" + token);
  return req;
};
async function customer() {
  const user = await User.create({
    name: "Customer",
    email: randomUUID() + "@example.test",
    googleSub: randomUUID(),
  });
  return {
    id: user.id,
    token: await issueToken(c, user.id, user.sessionVersion),
  };
}
async function item(
  category: mongoose.Types.ObjectId,
  values: Partial<{
    name: string;
    price: number;
    discount: number;
    stock: number;
    active: boolean;
    slug: string;
  }> = {},
) {
  const suffix = randomUUID().slice(0, 8);
  return Product.create({
    name: values.name ?? "Rice " + suffix,
    slug: values.slug ?? "rice-" + suffix,
    category,
    unit: "kg",
    size: 1,
    price: values.price ?? 100,
    discount: values.discount ?? 0,
    stock: values.stock ?? 4,
    diet: ["vegan"],
    image: "/images/grains.webp",
    active: values.active ?? true,
  });
}
async function deliveredOrder(user: string, product: string) {
  return Order.create({
    user,
    status: "delivered",
    method: "cod",
    requestId: randomUUID(),
    delivery: {
      recipient: "Customer",
      phone: "01700000000",
      street: "1 Test Road",
      area: "Dhaka",
      district: "Dhaka",
      postcode: "1207",
    },
    deliveryFee: 0,
    total: 100,
    items: [
      {
        product,
        quantity: 1,
        unitPrice: 100,
        name: "Test grocery",
        size: 1,
        unit: "kg",
      },
    ],
  });
}

it("filters before pagination, uses effective BDT price, hides inactive records and returns true related products", async () => {
  const c1 = await Category.create({
    name: "Rice " + randomUUID().slice(0, 6),
    slug: "rice-" + randomUUID().slice(0, 6),
    active: true,
  });
  const inactiveCategory = await Category.create({
    name: "Hidden " + randomUUID().slice(0, 6),
    slug: "hidden-" + randomUUID().slice(0, 6),
    active: false,
  });
  const low = await item(c1._id, {
    name: "Discovery low",
    price: 125,
    discount: 25,
    slug: "discovery-low-" + randomUUID().slice(0, 5),
  });
  const target = await item(c1._id, {
    name: "Discovery target",
    price: 150,
    discount: 20,
    slug: "discovery-target-" + randomUUID().slice(0, 5),
  });
  await item(c1._id, { active: false, name: "Hidden product" });
  await item(inactiveCategory._id, { name: "Hidden category product" });
  const list = await request(app)
    .get(
      "/api/v1/products?category=" +
        c1.slug +
        "&minPrice=120&maxPrice=130&sort=price&page=1&limit=1",
    )
    .expect(200);
  expect(list.body.data).toHaveLength(1);
  expect(list.body.data[0]).toMatchObject({
    id: String(target._id),
    effectivePrice: 130,
  });
  expect(list.body.meta.total).toBe(1);
  const hidden = await request(app)
    .get("/api/v1/products?category=" + inactiveCategory.slug)
    .expect(200);
  expect(hidden.body.data).toEqual([]);
  const hiddenSearch = await request(app)
    .get("/api/v1/products?q=Hidden")
    .expect(200);
  expect(hiddenSearch.body.data).toEqual([]);
  await request(app).get("/api/v1/products/hidden-product").expect(404);
  const related = await request(app)
    .get("/api/v1/products/" + target.slug + "/related")
    .expect(200);
  expect(related.body.data.map((x: { id: string }) => x.id)).toContain(
    String(low._id),
  );
  expect(related.body.data.map((x: { id: string }) => x.id)).not.toContain(
    String(target._id),
  );
  expect(related.body.data).toHaveLength(1);
});

it("keeps wishlist customer-scoped, idempotent and inaccessible without customer auth", async () => {
  const category = await Category.create({
    name: "Wish " + randomUUID().slice(0, 6),
    slug: "wish-" + randomUUID().slice(0, 6),
  });
  const product = await item(category._id);
  const a = await customer(),
    b = await customer();
  await request(app).get("/api/v1/wishlist").expect(401);
  await key("put", "wishlist/" + product.id)
    .send({})
    .expect(401);
  await key("put", "wishlist/" + product.id, a.token)
    .send({})
    .expect(204);
  await key("put", "wishlist/" + product.id, a.token)
    .send({})
    .expect(204);
  await expect(
    Wishlist.countDocuments({ user: a.id, product: product.id }),
  ).resolves.toBe(1);
  expect(
    (
      await request(app)
        .get("/api/v1/wishlist")
        .set("Cookie", "session=" + b.token)
        .expect(200)
    ).body.data,
  ).toEqual([]);
  await key("delete", "wishlist/" + product.id, b.token)
    .send({})
    .expect(204);
  await expect(
    Wishlist.countDocuments({ user: a.id, product: product.id }),
  ).resolves.toBe(1);
  await key("delete", "wishlist/" + product.id, a.token)
    .send({})
    .expect(204);
  await expect(
    Wishlist.countDocuments({ user: a.id, product: product.id }),
  ).resolves.toBe(0);
});

it("verifies delivered-order ownership and exposes edit/delete only to the review owner", async () => {
  const category = await Category.create({
    name: "Review " + randomUUID().slice(0, 6),
    slug: "review-" + randomUUID().slice(0, 6),
  });
  const product = await item(category._id),
    owner = await customer(),
    other = await customer();
  const order = await deliveredOrder(owner.id, product.id);
  await key("put", "products/" + product.id + "/review", owner.token)
    .send({ rating: 6, body: "Invalid rating", orderId: order.id })
    .expect(400);
  await key("put", "products/" + product.id + "/review", other.token)
    .send({ rating: 5, body: "Not their order", orderId: order.id })
    .expect(403);
  await key("put", "products/" + product.id + "/review", owner.token)
    .send({ rating: 4, body: "Good", orderId: order.id })
    .expect(200);
  let reviews = await request(app)
    .get("/api/v1/products/" + product.id + "/reviews")
    .set("Cookie", "session=" + owner.token)
    .expect(200);
  expect(reviews.body.data[0]).toMatchObject({
    canEdit: true,
    orderId: order.id,
    verifiedPurchase: true,
  });
  reviews = await request(app)
    .get("/api/v1/products/" + product.id + "/reviews")
    .set("Cookie", "session=" + other.token)
    .expect(200);
  expect(reviews.body.data[0]).toMatchObject({ canEdit: false });
  await key("delete", "products/" + product.id + "/review", other.token)
    .send({})
    .expect(404);
  await key("put", "products/" + product.id + "/review", owner.token)
    .send({ rating: 5, body: "Edited", orderId: order.id })
    .expect(200);
  await expect(
    Review.countDocuments({ user: owner.id, product: product.id }),
  ).resolves.toBe(1);
  await key("delete", "products/" + product.id + "/review", owner.token)
    .send({})
    .expect(204);
  await expect(
    Review.countDocuments({ user: owner.id, product: product.id }),
  ).resolves.toBe(0);
});
