import { afterAll, beforeAll, afterEach, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import bcrypt from "bcrypt";
import request from "supertest";
import { io, type Socket } from "socket.io-client";
import { isolatedDatabase, stopIsolatedDatabase } from "./isolated.js";
import { User, Session } from "../src/models.js";
import { createApp } from "../src/app.js";
import { issueToken, activeSession } from "../src/security.js";

const origin = "http://localhost:5173",
  c = {
    NODE_ENV: "test" as const,
    CLIENT_ORIGIN: origin,
    JWT_SECRET: randomUUID(),
    PORT: 4000,
    MONGODB_URI: "mongodb://127.0.0.1/freshnest_test_auth",
  };
const api = createApp(c),
  path = "/api/v1/auth/",
  old = randomUUID(),
  next = randomUUID();
let db: Awaited<ReturnType<typeof isolatedDatabase>>, url: string, hash: string;
const clients: Socket[] = [];
beforeAll(async () => {
  db = await isolatedDatabase("auth");
  hash = await bcrypt.hash(old, 12);
  api.server.listen(0, "127.0.0.1");
  await once(api.server, "listening");
  const a = api.server.address();
  if (!a || typeof a === "string") throw Error();
  url = "http://127.0.0.1:" + a.port;
});
afterEach(() => {
  clients.splice(0).forEach((s) => s.disconnect());
});
afterAll(async () => {
  await api.io.close();
  await stopIsolatedDatabase(db);
});
async function account(kind = "customer") {
  const user = await User.create({
    email: randomUUID() + "@example.test",
    name: "Tester",
    role: kind === "admin" ? "admin" : "customer",
    passwordHash: kind === "google" ? undefined : hash,
    googleSub: ["linked", "google"].includes(kind) ? randomUUID() : undefined,
  });
  const token = await issueToken(c, user.id, 0);
  return { user, token };
}
const post = (route: string, token = "") =>
  request(api.app)
    .post(path + route)
    .set("Origin", origin)
    .set("X-FreshNest", "1")
    .set("Cookie", "session=" + token);
const change = (token: string, body: object = {}) =>
  post("password/change", token).send({
    currentPassword: old,
    newPassword: next,
    ...body,
  });
const auth = (token: string) =>
  request(api.app)
    .get(path + "security")
    .set("Cookie", "session=" + token);
function socket(token: string) {
  const s = io(url, {
    transports: ["websocket"],
    extraHeaders: { Origin: origin, Cookie: "session=" + token },
    auth: { id: randomUUID(), role: "admin" },
    forceNew: true,
    reconnection: false,
  });
  clients.push(s);
  return s;
}
async function open(token: string) {
  const s = socket(token);
  await once(s, "connect");
  return s;
}
it("requires customer, CSRF, origin and strict policy, without mutating on failure", async () => {
  const { user, token } = await account();
  await change("").expect(401);
  await change((await account("admin")).token).expect(403);
  for (const headers of [{ Origin: origin }, { "X-FreshNest": "1" }]) {
    await request(api.app)
      .post(path + "password/change")
      .set(headers)
      .set("Cookie", "session=" + token)
      .send({})
      .expect(403);
  }
  await change(token, { currentPassword: undefined }).expect(400);
  await change(token, { currentPassword: "" }).expect(400);
  await change(token, { newPassword: "short" }).expect(400);
  await change(token, { newPassword: "ক".repeat(25) }).expect(400);
  await change(token, { userId: (await account()).user.id }).expect(400);
  await change(token).expect(429);
  expect((await User.findById(user.id)).sessionVersion).toBe(0);
  await auth(token).expect(200);
});
it("rejects incorrect, repeated and Google-only credentials", async () => {
  const { token } = await account();
  await change(token, { currentPassword: randomUUID() }).expect(400);
  await change(token, { newPassword: old }).expect(400);
  await auth(token).expect(200);
  const google = await account("google");
  await auth(google.token).expect(200, {
    data: { localPassword: false, google: true },
  });
  await change(google.token).expect(403);
});

it("changes a linked password exactly once and invalidates all old sessions including racing logins", async () => {
  const { user, token } = await account("linked");
  const second = await issueToken(c, user.id, 0);
  await auth(token).expect(200, {
    data: { localPassword: true, google: true },
  });
  const a = await open(token),
    b = await open(second);
  const gone = Promise.all([once(a, "disconnect"), once(b, "disconnect")]);
  const alternative = randomUUID();
  const [x, y, racing] = await Promise.all([
    change(token),
    change(second, { newPassword: alternative }),
    post("login").send({ email: user.email, password: old }),
  ]);
  expect([x.status, y.status].sort()[0]).toBe(200);
  expect([401, 409]).toContain([x.status, y.status].sort()[1]);
  const winner = x.status === 200 ? x : y;
  expect(winner.body).toEqual({ data: { ok: true } });
  expect(winner.headers["set-cookie"][0].startsWith("session=;")).toBe(true);
  await gone;
  expect([200, 401]).toContain(racing.status);
  if (racing.status === 200)
    expect(
      await activeSession(
        c,
        racing.headers["set-cookie"][0].split(";")[0].slice(8),
      ),
    ).toBeNull();
  await auth(token).expect(401);
  await auth(second).expect(401);
  expect(await Session.countDocuments({ user: user.id })).toBe(0);
  const stored = await User.findById(user.id).select("+passwordHash").orFail();
  expect(stored.sessionVersion).toBe(1);
  expect(bcrypt.getRounds(stored.passwordHash!)).toBe(12);
  await post("login").send({ email: user.email, password: old }).expect(401);
  await post("login")
    .send({
      email: user.email,
      password: x.status === 200 ? alternative : next,
    })
    .expect(401);
  await post("login")
    .send({
      email: user.email,
      password: x.status === 200 ? next : alternative,
    })
    .expect(200);
  await expect(issueToken(c, user.id, 0)).rejects.toMatchObject({
    status: 401,
  });
  await auth(token).expect(401);
});
it("disconnects idle sockets by session, then by generation, and isolates other users", async () => {
  const { user, token } = await account(),
    other = await account(),
    second = await issueToken(c, user.id, 0);
  const [a, b, d, e] = await Promise.all([
    open(token),
    open(token),
    open(second),
    open(other.token),
  ]);
  const gone = Promise.all([once(a, "disconnect"), once(b, "disconnect")]);
  await post("logout", token).send({}).expect(200);
  await gone;
  expect(d.connected && e.connected).toBe(true);
  const received = once(d, "probe");
  let leaked = false;
  e.on("probe", () => {
    leaked = true;
  });
  await api.sockets.deliverPrivate(user.id, "probe", 1);
  await received;
  const revoked = once(d, "disconnect");
  const concurrent = post("login")
    .send({ email: user.email, password: old })
    .then((r) => r);
  await api.sessions.revokeAll(user.id, 0);
  await revoked;
  const raced = await concurrent;
  if (raced.status === 200) {
    const value = raced.headers["set-cookie"][0].split(";")[0].slice(8);
    const identity = await activeSession(c, value);
    if (identity) expect(identity.version).toBe(1);
  } else expect(raced.status).toBe(401);
  const fresh = await issueToken(c, user.id, 1),
    s = await open(fresh);
  await expect(api.sessions.revokeAll(user.id, 0)).rejects.toMatchObject({
    status: 409,
  });
  await auth(fresh).expect(200);
  const message = once(s, "probe");
  await api.sockets.deliverPrivate(user.id, "probe", 2);
  await message;
  expect(s.connected && e.connected && !leaked).toBe(true);
  await auth(second).expect(401);
  await once(socket(token), "connect_error");
  await once(socket("invalid"), "connect_error");
});
it("handles handshake racing revocation and prevents stale or deleted private delivery", async () => {
  const { user, token } = await account();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let ready!: () => void;
  const arrived = new Promise<void>((resolve) => {
    ready = resolve;
  });
  api.io.use(async (s, next) => {
    if (s.data.user.id === user.id) {
      ready();
      await gate;
    }
    next();
  });
  const pending = socket(token);
  let leaked = false;
  pending.on("probe", () => {
    leaked = true;
  });
  const closed = Promise.race([
    once(pending, "disconnect"),
    once(pending, "connect_error"),
  ]);
  await arrived;
  await api.sessions.revokeAll(user.id, 0);
  release();
  await closed;
  for (const deleted of [true, false]) {
    const t = await issueToken(c, user.id, 1),
      client = await open(t);
    client.on("probe", () => {
      leaked = true;
    });
    const done = once(client, "disconnect");
    if (deleted) await Session.deleteMany({ user: user.id });
    else
      await User.updateOne({ _id: user.id }, { $inc: { sessionVersion: 1 } });
    await api.sockets.deliverPrivate(user.id, "probe", 0);
    await done;
  }
  expect(leaked).toBe(false);
});
it("expires idle sockets without another packet", async () => {
  const { token, user } = await account();
  await Session.updateOne(
    { user: user.id },
    { expiresAt: new Date(Date.now() + 1800) },
  );
  const s = await open(token);
  await once(s, "disconnect");
  await auth(token).expect(401);
});

it("rolls back the credential update if the authenticated session was removed before commit", async () => {
  const { user, token } = await account();
  const actor = await activeSession(c, token);
  if (!actor) throw Error("Missing test identity");
  await api.sessions.logout(actor);
  await expect(
    api.sessions.changePassword(actor, {
      currentPassword: old,
      newPassword: next,
    }),
  ).rejects.toMatchObject({ status: 401 });
  const stored = await User.findById(user.id).select("+passwordHash").orFail();
  expect(stored.sessionVersion).toBe(0);
  expect(stored.passwordHash === hash).toBe(true);
});
it("rejects a changed original hash and authorizes only verified identities on incoming packets", async () => {
  const { user, token } = await account();
  const client = await open(token);
  const serverSocket = api.io.sockets.sockets.get(client.id!)!;
  expect(serverSocket.data.user).toEqual({ id: user.id, role: "customer" });
  let accepted = false;
  serverSocket.on("test-packet", () => {
    accepted = true;
  });
  const gone = once(client, "disconnect");
  await Session.deleteMany({ user: user.id });
  client.emit("test-packet", { role: "admin" });
  await gone;
  expect(accepted).toBe(false);
  const fresh = await issueToken(c, user.id, 0);
  const original = await activeSession(c, fresh);
  if (!original) throw Error("Missing identity");
  const updated = await bcrypt.hash(randomUUID(), 12);
  const compare = bcrypt.compare.bind(bcrypt);
  const verification = vi
    .spyOn(bcrypt, "compare")
    .mockImplementationOnce(async (plain: string, digest: string) => {
      const valid = await compare(plain, digest);
      await User.updateOne(
        { _id: user.id },
        { $set: { passwordHash: updated } },
      );
      return valid;
    });
  try {
    await expect(
      api.sessions.changePassword(original, {
        currentPassword: old,
        newPassword: next,
      }),
    ).rejects.toMatchObject({ status: 409 });
  } finally {
    verification.mockRestore();
  }
  expect(
    (await User.findById(user.id).select("+passwordHash").orFail())
      .passwordHash === updated,
  ).toBe(true);
});

it("accepts exactly 72 UTF-8 bytes without leaking credentials to responses or logs", async () => {
  const { token, user } = await account();
  const identity = await activeSession(c, token);
  const replacement = "ক".repeat(24);
  const logs = ["log", "warn", "error", "info", "debug"].map((method) =>
    vi.spyOn(console, method as "log").mockImplementation(() => {}),
  );
  try {
    const failed = await change(token, { currentPassword: next }).expect(400);
    const success = await change(token, { newPassword: replacement }).expect(
      200,
    );
    const stored = await User.findById(user.id)
      .select("+passwordHash")
      .orFail();
    expect(await bcrypt.compare(replacement, stored.passwordHash!)).toBe(true);
    const output = JSON.stringify([
      failed.body,
      success.body,
      logs.map((spy) => spy.mock.calls),
    ]);
    expect(
      [
        token,
        identity!.sessionId,
        old,
        next,
        hash,
        replacement,
        stored.passwordHash!,
      ].some((value) => output.includes(value)),
    ).toBe(false);
  } finally {
    for (const spy of logs) spy.mockRestore();
  }
});

it("stops private traffic during logout while another live session continues", async () => {
  const { token, user } = await account(),
    other = await issueToken(c, user.id, 0);
  const [a, b] = await Promise.all([open(token), open(other)]);
  const closed = once(a, "disconnect");
  const invalid: string[] = [];
  a.on("probe", (value) => {
    if (value === "after") invalid.push(value);
  });
  await Promise.all([
    api.sockets.deliverPrivate(user.id, "probe", "during"),
    post("logout", token).send({}).expect(200),
  ]);
  await closed;
  const delivered = once(b, "probe");
  await api.sockets.deliverPrivate(user.id, "probe", "after");
  expect((await delivered)[0]).toBe("after");
  expect(invalid).toEqual([]);
});
