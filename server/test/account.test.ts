import { afterAll, beforeAll, expect, it, vi } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { isolatedDatabase, stopIsolatedDatabase } from "./isolated.js";
import { createApp } from "../src/app.js";
import { config } from "../src/security.js";
import { Address, User } from "../src/models.js";

let db: Awaited<ReturnType<typeof isolatedDatabase>>;
const origin = "http://localhost:5173";
const c = config.parse({ NODE_ENV: "test", MONGODB_URI: "mongodb://127.0.0.1/freshnest_test_test", PORT: 4000, CLIENT_ORIGIN: origin, JWT_SECRET: randomUUID() });
const app = createApp(c).app;
const post = (path: string) => request(app).post("/api/v1/" + path).set("Origin", origin).set("X-FreshNest", "1").set("Content-Type", "application/json");
const patch = (path: string, cookie: string) => request(app).patch("/api/v1/" + path).set("Cookie", cookie).set("Origin", origin).set("X-FreshNest", "1").set("Content-Type", "application/json");
const get = (path: string, cookie?: string) => { const req = request(app).get("/api/v1/" + path); return cookie ? req.set("Cookie", cookie) : req; };
const del = (path: string, cookie: string) => request(app).delete("/api/v1/" + path).set("Cookie", cookie).set("Origin", origin).set("X-FreshNest", "1").set("Content-Type", "application/json").send({});
const register = async (email: string) => {
  const response = await post("auth/register").send({ name: "Account Customer", email, password: "correct horse battery staple" }).expect(201);
  return { id: response.body.data.id as string, cookie: (response.headers["set-cookie"] as string[])[0]!.split(";")[0]! };
};
const sample = (recipient: string) => ({ recipient, phone: "01712345678", street: "12 Lake Road", area: "Dhanmondi", district: "Dhaka", postcode: "1209" });

beforeAll(async () => { db = await isolatedDatabase("test"); });
afterAll(async () => { await stopIsolatedDatabase(db); });

it("returns and edits only allowlisted profile fields; phone is not part of the existing profile contract", async () => {
  const customer = await register("account-" + randomUUID() + "@example.test");
  expect((await get("me", customer.cookie).expect(200)).body.data).toMatchObject({ id: customer.id, name: "Account Customer", role: "customer" });
  await patch("me", customer.cookie).send({ name: " Updated Name ", role: "admin" }).expect(400);
  await patch("me", customer.cookie).send({ name: "  Updated Name  " }).expect(200).then((r) => expect(r.body.data.name).toBe("Updated Name"));
  const stored = await User.findById(customer.id).orFail();
  expect(stored.role).toBe("customer");
  await patch("me", customer.cookie).send({ phone: "01712345678" }).expect(400);
  await patch("me", customer.cookie).set("Origin", "http://attacker.test").send({ name: "Blocked" }).expect(403);
  await patch("me", "").send({ name: "No session" }).expect(401);
});

it("keeps exactly one default through CRUD, ownership checks, and legacy normalization", async () => {
  const a = await register("addresses-" + randomUUID() + "@example.test");
  const b = await register("addresses-" + randomUUID() + "@example.test");
  await post("addresses").set("Cookie", a.cookie).send({ ...sample("Invalid"), phone: "123" }).expect(400);
  await request(app).post("/api/v1/addresses").set("Cookie", a.cookie).send(sample("Blocked" )).expect(403);
  const first = await post("addresses").set("Cookie", a.cookie).send(sample("A One")).expect(201);
  const second = await post("addresses").set("Cookie", a.cookie).send(sample("A Two")).expect(201);
  expect(first.body.data.isDefault).toBe(true);
  expect(second.body.data.isDefault).toBe(false);
  await patch("addresses/" + second.body.data.id, a.cookie).send({ isDefault: true }).expect(200);
  expect((await get("addresses", a.cookie)).body.data.filter((x: Address) => x.isDefault)).toHaveLength(1);
  await patch("addresses/" + second.body.data.id, b.cookie).send({ area: "Uttara" }).expect(404);
  await patch("addresses/" + second.body.data.id, a.cookie).send({ recipient: "A Updated" }).expect(200);
  await del("addresses/" + second.body.data.id, a.cookie).expect(200);
  let rows = (await get("addresses", a.cookie)).body.data as Address[];
  expect(rows).toHaveLength(1);
  expect(rows[0]!.isDefault).toBe(true);
  await del("addresses/" + rows[0]!.id, a.cookie).expect(200);
  expect((await get("addresses", a.cookie)).body.data).toHaveLength(0);

  const oldA = await Address.create({ ...sample("Legacy A"), user: a.id, isDefault: false });
  await Address.create({ ...sample("Legacy B"), user: a.id, isDefault: false });
  rows = (await get("addresses", a.cookie)).body.data as Address[];
  expect(rows.filter((x) => x.isDefault)).toHaveLength(1);
  expect(rows.find((x) => x.id === oldA.id)?.isDefault).toBe(true);
});

it("rolls back the owner lock when an address write fails inside the transaction", async () => {
  const customer = await register("rollback-" + randomUUID() + "@example.test");
  const save = vi.spyOn(Address.prototype, "save").mockRejectedValueOnce(new Error("injected address write failure"));
  const response = await post("addresses").set("Cookie", customer.cookie).send(sample("Rollback address")).expect(500);
  save.mockRestore();
  expect(response.body.error.message).not.toContain("injected");
  expect(await Address.countDocuments({ user: customer.id })).toBe(0);
  expect((await User.findById(customer.id).orFail()).addressRevision).toBe(0);
});

it("serializes concurrent address writes and default selection", async () => {
  const customer = await register("race-" + randomUUID() + "@example.test");
  const creations = await Promise.all(Array.from({ length: 4 }, (_, i) => post("addresses").set("Cookie", customer.cookie).send(sample("Race " + i))));
  expect(creations.every((r) => r.status === 201)).toBe(true);
  const all = (await get("addresses", customer.cookie)).body.data as Address[];
  expect(all.filter((x) => x.isDefault)).toHaveLength(1);
  const choices = await Promise.all(all.slice(1).map((a) => patch("addresses/" + a.id, customer.cookie).send({ isDefault: true })));
  expect(choices.every((r) => r.status === 200)).toBe(true);
  expect(((await get("addresses", customer.cookie)).body.data as Address[]).filter((x) => x.isDefault)).toHaveLength(1);
});
