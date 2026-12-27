import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import request from "supertest";
import { io, type Socket } from "socket.io-client";
import { once } from "node:events";
import bcrypt from "bcrypt";
import { randomUUID } from "node:crypto";
import mongoose, { Types } from "mongoose";
import { Conversation, ConversationRead, Message, Notification, User } from "../src/models.js";
import { createApp } from "../src/app.js";
import { issueToken } from "../src/security.js";
import { isolatedDatabase, stopIsolatedDatabase } from "./isolated.js";
import { migrateSupportData } from "../src/modules/support/migration.js";

const origin = "http://localhost:5173";
const c = { NODE_ENV: "test" as const, CLIENT_ORIGIN: origin, JWT_SECRET: randomUUID(), PORT: 4000, MONGODB_URI: "mongodb://127.0.0.1/freshnest_test_test" };
const app = createApp(c);
let db: Awaited<ReturnType<typeof isolatedDatabase>>;
let serverUrl = "";
const sockets: Socket[] = [];

beforeAll(async () => {
  db = await isolatedDatabase("test");
  app.server.listen(0, "127.0.0.1");
  await once(app.server, "listening");
  const address = app.server.address();
  if (!address || typeof address === "string") throw Error("Support test server did not listen");
  serverUrl = `http://127.0.0.1:${address.port}`;
});
afterEach(() => sockets.splice(0).forEach((socket) => socket.disconnect()));
afterAll(async () => { await app.io.close(); await stopIsolatedDatabase(db); });

async function account(role: "customer" | "admin" = "customer") {
  const passwordHash = await bcrypt.hash(randomUUID(), 4);
  const user = await User.create({ email: `${randomUUID()}@example.test`, name: role === "admin" ? "Support Agent" : "Customer Test", role, passwordHash });
  const token = await issueToken(c, user.id, user.sessionVersion);
  return { user, token, cookie: `session=${token}` };
}
const get = (path: string, cookie: string) => request(app.app).get("/api/v1/" + path).set("Cookie", cookie);
const write = (method: "post" | "patch", path: string, cookie: string) => request(app.app)[method]("/api/v1/" + path).set("Cookie", cookie).set("Origin", origin).set("X-FreshNest", "1").set("Content-Type", "application/json");
function socket(cookie: string) {
  const client = io(serverUrl, { transports: ["websocket"], extraHeaders: { Origin: origin, Cookie: cookie }, forceNew: true, reconnection: false });
  sockets.push(client);
  return client;
}
async function connected(cookie: string) { const client = socket(cookie); await once(client, "connect"); return client; }
async function start(cookie: string) {
  const response = await write("post", "support/conversations", cookie).send({}).expect(201);
  return response.body.data as { id: string; status: string; lastSequence: number };
}
function claim(id: string, cookie: string) {
  return write("patch", `support/conversations/${id}`, cookie).send({ action: "claim" });
}

it("serializes open conversations and admin claims; hides unassigned history and identity", async () => {
  const customer = await account(), adminA = await account("admin"), adminB = await account("admin"), stranger = await account();
  const starts = await Promise.all(Array.from({ length: 6 }, () => write("post", "support/conversations", customer.cookie).send({})));
  expect(starts.every((r) => [200, 201].includes(r.status))).toBe(true);
  const id = starts[0]!.body.data.id as string;
  expect(new Set(starts.map((r) => r.body.data.id)).size).toBe(1);
  expect(await Conversation.countDocuments({ user: customer.user.id, status: "open" })).toBe(1);
  const sent = await write("post", `support/conversations/${id}/messages`, customer.cookie).send({ body: "private pre-claim text", clientMessageId: randomUUID() }).expect(201);
  const queue = await get("support/conversations?view=unassigned", adminA.cookie).expect(200);
  expect(queue.body.data[0]).toMatchObject({ id, status: "open", unreadCount: 1 });
  expect(queue.body.data[0]).not.toHaveProperty("customerName");
  expect(queue.body.data[0]).not.toHaveProperty("customerEmail");
  expect(JSON.stringify(queue.body)).not.toContain(customer.user.email);
  await get(`support/conversations/${id}/messages`, adminA.cookie).expect(404);
  await get(`support/conversations/${id}/messages`, stranger.cookie).expect(404);
  const claims = await Promise.all([claim(id, adminA.cookie).send({ action: "claim" }), claim(id, adminB.cookie).send({ action: "claim" })]);
  expect(claims.map((r) => r.status).sort()).toEqual([200, 409]);
  const winner = claims[0]!.status === 200 ? adminA : adminB;
  const loser = claims[0]!.status === 409 ? adminA : adminB;
  expect((await get(`support/conversations/${id}/messages`, winner.cookie).expect(200)).body.data[0].body).toBe("private pre-claim text");
  await get(`support/conversations/${id}/messages`, loser.cookie).expect(404);
  await get(`support/conversations/${id}/messages`, stranger.cookie).expect(404);
  expect((await get("support/notifications", adminA.cookie)).body.data.every((n: { type: string; preview: string }) => n.type === "support_request" && n.preview === "A customer is waiting for support.")).toBe(true);
  expect(sent.body.data.sequence).toBe(1);
});

it("persists idempotent sequenced messages and notifications in one transaction; read cursors only move forward", async () => {
  const customer = await account(), agent = await account("admin"), other = await account();
  const conversation = await start(customer.cookie);
  await claim(conversation.id, agent.cookie).send({ action: "claim" }).expect(200);
  const key = randomUUID();
  const writes = await Promise.all([
    write("post", `support/conversations/${conversation.id}/messages`, customer.cookie).send({ body: "Hello support", clientMessageId: key }),
    write("post", `support/conversations/${conversation.id}/messages`, customer.cookie).send({ body: "Hello support", clientMessageId: key }),
  ]);
  expect(writes.map((r) => r.status).sort()).toEqual([200, 201]);
  expect(await Message.countDocuments({ conversation: conversation.id, sender: customer.user.id, clientMessageId: key })).toBe(1);
  await write("post", `support/conversations/${conversation.id}/messages`, customer.cookie).send({ body: "Different content", clientMessageId: key }).expect(409);
  const reply = await write("post", `support/conversations/${conversation.id}/messages`, agent.cookie).send({ body: "We can help", clientMessageId: randomUUID() }).expect(201);
  expect(reply.body.data.sequence).toBe(2);
  const cursors = await Promise.all([
    write("patch", `support/conversations/${conversation.id}/read`, customer.cookie).send({ sequence: 2 }),
    write("patch", `support/conversations/${conversation.id}/read`, customer.cookie).send({ sequence: 1 }),
  ]);
  expect(cursors.every((r) => r.status === 200)).toBe(true);
  expect((await ConversationRead.findOne({ conversation: conversation.id, user: customer.user.id }).orFail()).lastReadSequence).toBe(2);
  await write("patch", `support/conversations/${conversation.id}/read`, customer.cookie).send({ sequence: 3 }).expect(400);
  const unrelated = await start(other.cookie);
  await write("patch", `support/conversations/${unrelated.id}/read`, other.cookie).send({ sequence: 1 }).expect(400);
  expect((await get("support/notifications", customer.cookie)).body.data.map((n: { type: string }) => n.type).sort()).toEqual(["support_claimed", "support_message"]);
  const agentNotifications = (await get("support/notifications", agent.cookie).expect(200)).body.data;
  expect(agentNotifications).toHaveLength(1);
  expect(agentNotifications[0].preview).toBe("Hello support");
  await write("patch", `support/notifications/${agentNotifications[0].id}/read`, customer.cookie).send({}).expect(404);
  await write("patch", `support/notifications/${agentNotifications[0].id}/read`, agent.cookie).send({}).expect(200);
  await write("patch", `support/notifications/${agentNotifications[0].id}/read`, agent.cookie).send({}).expect(200);
  expect((await get("support/unread-counts", agent.cookie).expect(200)).body.data.notifications).toBe(0);
});

it("rolls back sequence and message when notification persistence fails", async () => {
  const customer = await account(), agent = await account("admin");
  const conversation = await start(customer.cookie);
  await claim(conversation.id, agent.cookie).send({ action: "claim" }).expect(200);
  const insert = vi.spyOn(Notification, "insertMany").mockRejectedValueOnce(new Error("injected persistence failure"));
  try {
    await write("post", `support/conversations/${conversation.id}/messages`, customer.cookie).send({ body: "Must roll back", clientMessageId: randomUUID() }).expect(500);
  } finally { insert.mockRestore(); }
  expect(await Message.countDocuments({ conversation: conversation.id })).toBe(0);
  expect((await Conversation.findById(conversation.id).orFail()).lastSequence).toBe(0);
  expect(await Notification.countDocuments({ relatedId: conversation.id, type: "support_message" })).toBe(0);
});

it("keeps committed data after delivery failure, rejects closed writes, and serializes close with sends", async () => {
  const customer = await account(), agent = await account("admin");
  const conversation = await start(customer.cookie);
  await claim(conversation.id, agent.cookie).send({ action: "claim" }).expect(200);
  const delivery = vi.spyOn(app.sockets, "deliverPrivate").mockRejectedValueOnce(new Error("socket unavailable"));
  const key = randomUUID();
  try {
    await write("post", `support/conversations/${conversation.id}/messages`, customer.cookie).send({ body: "Committed despite socket", clientMessageId: key }).expect(201);
  } finally { delivery.mockRestore(); }
  expect(await Message.countDocuments({ conversation: conversation.id, clientMessageId: key })).toBe(1);
  expect((await get(`support/conversations/${conversation.id}/messages`, customer.cookie).expect(200)).body.data[0].body).toBe("Committed despite socket");
  const racedKey = randomUUID();
  const [send, close] = await Promise.all([
    write("post", `support/conversations/${conversation.id}/messages`, customer.cookie).send({ body: "Close race", clientMessageId: racedKey }),
    write("patch", `support/conversations/${conversation.id}`, agent.cookie).send({ action: "close" }),
  ]);
  expect([200, 201, 409]).toContain(send.status);
  expect(close.status).toBe(200);
  await write("post", `support/conversations/${conversation.id}/messages`, customer.cookie).send({ body: "Rejected after close", clientMessageId: randomUUID() }).expect(409);
  expect((await Conversation.findById(conversation.id).orFail()).status).toBe("closed");
});

it("delivers only committed private messages through authenticated membership and generic unassigned alerts", async () => {
  const customer = await account(), agent = await account("admin"), other = await account();
  const conversation = await start(customer.cookie);
  const customerSocket = await connected(customer.cookie), adminSocket = await connected(agent.cookie), otherSocket = await connected(other.cookie);
  const generic = once(adminSocket, "notification:created");
  let leaked = false;
  adminSocket.on("message:created", () => { leaked = true; });
  const firstKey = randomUUID();
  await write("post", `support/conversations/${conversation.id}/messages`, customer.cookie).send({ body: "Do not expose this before claim", clientMessageId: firstKey }).expect(201);
  const alert = (await generic)[0] as { type: string; preview: string };
  expect(alert).toMatchObject({ type: "support_request", preview: "A customer is waiting for support." });
  expect(JSON.stringify(alert)).not.toContain("Do not expose this before claim");
  expect(leaked).toBe(false);
  await claim(conversation.id, agent.cookie).send({ action: "claim" }).expect(200);
  const received = once(adminSocket, "message:created");
  const key = randomUUID();
  await write("post", `support/conversations/${conversation.id}/messages`, customer.cookie).send({ body: "Private after claim", clientMessageId: key }).expect(201);
  expect((await received)[0]).toMatchObject({ conversationId: conversation.id, body: "Private after claim", clientMessageId: key, sequence: 2 });
  const unauthorizedJoin = await new Promise((resolve) => otherSocket.emit("conversation:join", { conversationId: conversation.id }, resolve));
  expect(unauthorizedJoin).toEqual({ error: "NOT_FOUND" });
  const authorizedJoin = await new Promise((resolve) => customerSocket.emit("conversation:join", { conversationId: conversation.id }, resolve));
  expect(authorizedJoin).toEqual({ ok: true });
});

it("backfills legacy sequence/idempotency fields without removing message records", async () => {
  const customer = await account();
  const conversation = await start(customer.cookie);
  const id = new Types.ObjectId();
  await Message.collection.insertOne({ _id: id, conversation: new Types.ObjectId(conversation.id), sender: new Types.ObjectId(customer.user.id), body: "Legacy body is preserved", createdAt: new Date("2024-01-02T00:00:00.000Z"), updatedAt: new Date("2024-01-02T00:00:00.000Z") });
  const result = await migrateSupportData();
  const migrated = await Message.findById(id).orFail();
  expect(result.migratedMessages).toBeGreaterThanOrEqual(1);
  expect(migrated).toMatchObject({ body: "Legacy body is preserved", sequence: 1, clientMessageId: `legacy-${id}` });
  expect(await Message.countDocuments({ conversation: conversation.id })).toBe(1);
});

it("creates the required unique support indexes on the isolated replica set", async () => {
  const database = mongoose.connection.db!;
  const messages = await database.collection("messages").indexes();
  const conversations = await database.collection("conversations").indexes();
  const reads = await database.collection("conversationreads").indexes();
  const notifications = await database.collection("notifications").indexes();
  expect(messages.some((index) => index.unique && index.key.conversation === 1 && index.key.sequence === 1)).toBe(true);
  expect(messages.some((index) => index.unique && index.key.conversation === 1 && index.key.sender === 1 && index.key.clientMessageId === 1)).toBe(true);
  expect(conversations.some((index) => index.unique && index.key.user === 1 && (index.partialFilterExpression as { status?: string } | undefined)?.status === "open")).toBe(true);
  expect(reads.some((index) => index.unique && index.key.conversation === 1 && index.key.user === 1)).toBe(true);
  expect(notifications.some((index) => index.unique && index.key.user === 1 && index.key.dedupeKey === 1)).toBe(true);
});
