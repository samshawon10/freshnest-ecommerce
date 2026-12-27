import {
  beforeAll,
  beforeEach,
  afterAll,
  afterEach,
  expect,
  it,
  vi,
} from "vitest";
import request from "supertest";
import { createHash, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { isolatedDatabase, stopIsolatedDatabase } from "./isolated.js";
import { createApp } from "../src/app.js";
import { config, principal } from "../src/security.js";
import { OAuthAttempt, Session, User } from "../src/models.js";

let db: Awaited<ReturnType<typeof isolatedDatabase>>;
const origin = "http://localhost:5173";
const c = config.parse({
  NODE_ENV: "test",
  MONGODB_URI: "mongodb://127.0.0.1/freshnest_test_auth",
  PORT: 4000,
  CLIENT_ORIGIN: origin,
  JWT_SECRET: randomUUID(),
  GOOGLE_CLIENT_ID: "test-client",
  GOOGLE_CLIENT_SECRET: randomUUID(),
  GOOGLE_REDIRECT_URI: "http://localhost:4000/api/v1/auth/google/callback",
});
let app: ReturnType<typeof createApp>["app"];
beforeEach(() => {
  app = createApp(c).app;
});
const person = {
  name: "Test Customer",
  email: "customer@example.test",
  password: randomUUID(),
};
const credentials = { email: person.email, password: person.password };
const post = (path: string, server = app) =>
  request(server)
    .post("/api/v1/auth/" + path)
    .set("Origin", origin)
    .set("X-FreshNest", "1");
const me = (cookie: string, path = "me") =>
  request(app)
    .get("/api/v1/" + path)
    .set("Cookie", cookie);
const cookie = (res: request.Response, name = "session") =>
  (res.headers["set-cookie"] as unknown as string[])
    .find((x) => x.startsWith(name + "="))!
    .split(";")[0];
beforeAll(async () => {
  db = await isolatedDatabase("auth");
});
afterEach(() => {
  vi.unstubAllGlobals();
});
afterAll(async () => {
  await stopIsolatedDatabase(db);
});

it("protects writes, validates strict fields and keeps local login available without Google", async () => {
  const local = createApp({
    ...c,
    GOOGLE_CLIENT_ID: undefined,
    GOOGLE_CLIENT_SECRET: undefined,
  }).app;
  await post("google/start", local).send({}).expect(503);
  await request(local).post("/api/v1/auth/register").send(person).expect(403);
  await post("register", local)
    .send({ ...person, role: "admin" })
    .expect(400);
  await post("register", local)
    .send({ ...person, password: "short" })
    .expect(400);
  await post("register", local)
    .send({ ...person, password: "💚".repeat(24) })
    .expect(400);
  const res = await post("register", local)
    .send({ ...person, email: person.email.toUpperCase() })
    .expect(201);
  expect(res.body.data).toEqual({
    id: expect.any(String),
    email: person.email,
    name: person.name,
    role: "customer",
  });
  expect(res.headers["set-cookie"][0]).toMatch(/HttpOnly.*SameSite=Lax/);
  const user = await User.findOne({ email: person.email })
    .select("+passwordHash")
    .orFail();
  expect(await bcrypt.compare(person.password, user.passwordHash!)).toBe(true);
  expect(bcrypt.getRounds(user.passwordHash!)).toBe(12);
  await post("register", local).send(person).expect(409);
  await post("login", local)
    .send({ ...credentials, role: "admin" })
    .expect(400);
  await post("login", local)
    .send({ ...credentials, password: randomUUID() })
    .expect(401);
  await post("login", local).send(credentials).expect(200);
});
it("enforces roles, expiry and revocation independently for concurrent sessions", async () => {
  const account = { ...person, email: "parallel@example.test" };
  const a = cookie(await post("register").send(account).expect(201));
  const b = cookie(
    await post("login")
      .send({ ...credentials, email: account.email })
      .expect(200),
  );
  expect(a).not.toBe(b);
  await request(app).get("/api/v1/me").expect(401);
  await me(a).expect(200);
  await me(a, "auth/admin-session").expect(403);
  const out = await post("logout").set("Cookie", a).send({}).expect(200);
  expect(out.headers["set-cookie"][0]).toContain("session=;");
  await me(a).expect(401);
  await me(b).expect(200);
  const token = b.slice(8);
  const { jti, sub, version } = jwt.decode(token) as jwt.JwtPayload;
  const expired = jwt.sign({ sub, jti, version }, c.JWT_SECRET, {
    issuer: "freshnest",
    audience: "freshnest-web",
    expiresIn: -1,
  });
  expect(await principal(c, expired)).toBeNull();
  for (const override of [{ issuer: "other" }, { audience: "other" }]) {
    const forged = jwt.sign({ sub, jti, version }, c.JWT_SECRET, {
      issuer: "freshnest",
      audience: "freshnest-web",
      expiresIn: 900,
      ...override,
    });
    expect(await principal(c, forged)).toBeNull();
  }
  await Session.updateOne({ _id: jti }, { expiresAt: new Date(0) });
  await me(b).expect(401);
  const admin = await User.create({
    name: "Admin",
    email: "admin@example.test",
    passwordHash: await bcrypt.hash(person.password, 12),
    role: "admin",
  });
  const login = await post("login")
    .send({ ...credentials, email: admin.email })
    .expect(200);
  await me(cookie(login), "auth/admin-session").expect(200);
});
it("throttles repeated attempts against one email", async () => {
  const isolated = createApp(c).app;
  for (let i = 0; i < 10; i++)
    await post("login", isolated)
      .send({ ...credentials, email: "absent@example.test" })
      .expect(401);
  await post("login", isolated)
    .send({ ...credentials, email: "absent@example.test" })
    .expect(429);
});

const pair = await generateKeyPair("RS256");
const other = await generateKeyPair("RS256");
const jwk = await exportJWK(pair.publicKey);
async function begin(session = "") {
  const start = await post("google/start")
    .set("Cookie", session)
    .send({ link: !!session })
    .expect(200);
  const params = new URL(start.body.data.url).searchParams;
  expect(params.get("code_challenge_method")).toBe("S256");
  expect(params.has("code_verifier")).toBe(false);
  return {
    params,
    jar: [cookie(start, "google_attempt"), session].filter(Boolean).join("; "),
    code: randomUUID(),
  };
}
type Attempt = Awaited<ReturnType<typeof begin>>;
function complete(a: Attempt, state: string | null = a.params.get("state")) {
  return request(app)
    .get("/api/v1/auth/google/callback")
    .query({
      ...(state ? { state } : {}),
      code: a.code,
      returnTo: "https://bad.example",
    })
    .set("Cookie", a.jar)
    .expect(303);
}
function provider(
  a: Attempt,
  claims: Record<string, unknown> = {},
  invalidSignature = false,
) {
  const mock = vi.fn(async (url: string, init: RequestInit) => {
    if (String(url) === "https://www.googleapis.com/oauth2/v3/certs")
      return Response.json({ keys: [{ ...jwk, kid: "fixture" }] });
    const body = init.body as URLSearchParams;
    const challenge = createHash("sha256")
      .update(body.get("code_verifier")!)
      .digest("base64url");
    if (
      String(url) !== "https://oauth2.googleapis.com/token" ||
      body.get("code") !== a.code ||
      body.get("client_secret") !== c.GOOGLE_CLIENT_SECRET ||
      challenge !== a.params.get("code_challenge")
    )
      return new Response(null, { status: 400 });
    const token = await new SignJWT({
      iss: "https://accounts.google.com",
      aud: c.GOOGLE_CLIENT_ID,
      sub: "google-1",
      email: "google@example.test",
      email_verified: true,
      nonce: a.params.get("nonce"),
      exp: Math.floor(Date.now() / 1000) + 120,
      ...claims,
    })
      .setIssuedAt()
      .setProtectedHeader({ alg: "RS256", kid: "fixture" })
      .sign(invalidSignature ? other.privateKey : pair.privateKey);
    return Response.json({ id_token: token });
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}
function failed(r: request.Response) {
  expect(r.headers.location).toBe(origin + "/login?google=failed");
  expect(
    r.headers["set-cookie"].some((s: string) => s.startsWith("session=")),
  ).toBe(false);
}
it("rejects missing, mismatched, expired and wrong-browser states before exchange", async () => {
  await post("google/start").send({ role: "admin" }).expect(400);
  await post("google/start").send({ link: true }).expect(401);
  const a = await begin(),
    b = await begin(),
    fetch = provider(a);
  failed(await complete(a, null));
  failed(await complete(a, "x".repeat(43)));
  failed(await complete({ ...a, jar: b.jar }));
  await OAuthAttempt.updateOne(
    {
      stateHash: createHash("sha256")
        .update(a.params.get("state")!)
        .digest("base64url"),
    },
    { expiresAt: new Date(0) },
  );
  failed(await complete(a));
  expect(fetch).not.toHaveBeenCalled();
});
it("rejects invalid signature, claims, nonce and PKCE failures", async () => {
  for (const claims of [
    { nonce: "wrong" },
    { aud: "wrong" },
    { exp: 1 },
    { iss: "https://other.test" },
    { email_verified: false },
    { email: "" },
    { sub: "" },
    { azp: "other" },
    {},
  ]) {
    const a = await begin();
    provider(a, claims, !Object.keys(claims).length);
    failed(await complete(a));
  }
  const a = await begin();
  a.params.set("code_challenge", "incorrect");
  provider(a);
  failed(await complete(a));
  failed(await complete(a));
  expect(await User.exists({ email: "google@example.test" })).toBeNull();
});
it("accepts a verified subject once, rejects state/code replay and never duplicates Google users", async () => {
  const a = await begin();
  provider(a);
  const results = await Promise.all([complete(a), complete(a)]);
  const ok = results.find((r) => r.headers.location === origin + "/account")!;
  await me(cookie(ok)).expect(200);
  failed(results.find((r) => r !== ok)!);
  const user = await User.findOne({ googleSub: "google-1" })
    .select("+passwordHash")
    .orFail();
  expect(user.passwordHash).toBeUndefined();
  expect(user.role).toBe("customer");
  await post("login")
    .send({ ...credentials, email: user.email })
    .expect(401);
  const b = await begin();
  const mock = provider(b);
  failed(await complete({ ...b, code: a.code }));
  failed(await complete(b));
  expect(mock).not.toHaveBeenCalled();
  const fresh = await begin();
  provider(fresh);
  expect((await complete(fresh)).headers.location).toBe(origin + "/account");
  expect(await User.countDocuments({ googleSub: "google-1" })).toBe(1);
});
it("requires an explicit matching signed-in link and rejects subject conflicts", async () => {
  const email = "link@example.test";
  await post("register")
    .send({ ...person, email })
    .expect(201);
  await User.create({
    name: "Other",
    email: "other@example.test",
    googleSub: "taken-subject",
  });
  const a = await begin();
  const identity = { email, sub: "google-2" };
  provider(a, identity);
  expect((await complete(a)).headers.location).toBe(
    origin + "/login?google=link",
  );
  expect(await User.exists({ googleSub: "google-2" })).toBeNull();
  const session = cookie(
    await post("login")
      .send({ ...credentials, email })
      .expect(200),
  );
  const wrong = await begin(session);
  provider(wrong, { ...identity, sub: "taken-subject" });
  failed(await complete(wrong));
  const lost = await begin(session);
  provider(lost, identity);
  failed(await complete({ ...lost, jar: lost.jar.split(";")[0] }));
  const link = await begin(session);
  provider(link, identity);
  const linked = await complete(link);
  expect(linked.headers.location).toBe(origin + "/account");
  await me(session).expect(401);
  await me(cookie(linked)).expect(200);
  expect(await User.exists({ email, googleSub: "google-2" })).toBeTruthy();
});
