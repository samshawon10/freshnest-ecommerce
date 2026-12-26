import { createHash, createHmac, randomBytes } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { z } from "zod";
import { accountEmail } from "@freshnest/shared";
import { OAuthAttempt, User } from "../../models.js";
import { activeSession, ApiError, type Config } from "../../security.js";

const keys = createRemoteJWKSet(
  new URL("https://www.googleapis.com/oauth2/v3/certs"),
);
const digest = (s: string) =>
  createHash("sha256").update(s).digest("base64url");
const secret = () => randomBytes(32).toString("base64url");
// Derive the single-use verifier server-side. Neither cookie nor database holds it.
const verifier = (c: Config, browser: string, state: string) =>
  createHmac("sha256", c.JWT_SECRET)
    .update("google-pkce:" + browser + ":" + state)
    .digest("base64url");
export const attemptMs = 300000;
export function configured(c: Config) {
  if (!c.GOOGLE_CLIENT_ID || !c.GOOGLE_CLIENT_SECRET || !c.GOOGLE_REDIRECT_URI)
    return false;
  const client = new URL(c.CLIENT_ORIGIN);
  const callback = new URL("/api/v1/auth/google/callback", client);
  if (
    c.NODE_ENV !== "production" &&
    ["localhost", "127.0.0.1"].includes(client.hostname)
  )
    callback.port = String(c.PORT);
  return callback.href === c.GOOGLE_REDIRECT_URI;
}
export async function begin(c: Config, linkSession?: string) {
  if (!configured(c)) throw new ApiError(503, "GOOGLE_UNAVAILABLE");
  const state = secret(),
    nonce = secret(),
    browser = secret();
  await OAuthAttempt.create({
    stateHash: digest(state),
    browserHash: digest(browser),
    nonceHash: digest(nonce),
    linkSession,
    expiresAt: new Date(Date.now() + attemptMs),
  });
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: c.GOOGLE_CLIENT_ID!,
    redirect_uri: c.GOOGLE_REDIRECT_URI!,
    response_type: "code",
    scope: "openid email profile",
    state,
    nonce,
    prompt: "select_account",
    code_challenge_method: "S256",
    code_challenge: digest(verifier(c, browser, state)),
  }).toString();
  return { browser, url: url.href };
}
const identity = z.object({
  sub: z.string().min(1).max(255).regex(/^\S+$/),
  email: accountEmail,
  email_verified: z.literal(true),
  nonce: z.string().min(1),
  name: z.string().trim().max(200).optional(),
  azp: z.string().optional(),
});
const opaque = z.string().regex(/^[\w-]{43}$/);
const callback = z.object({
  code: z.string().min(1).max(4096),
  state: opaque,
  iss: z.literal("https://accounts.google.com").optional(),
  error: z.never().optional(),
});
export async function finish(
  c: Config,
  query: unknown,
  cookie: unknown,
  session: unknown,
) {
  if (!configured(c)) throw Error();
  const { state } = z.object({ state: opaque }).parse(query);
  const browser = opaque.parse(cookie);
  // Atomic claim before network I/O. The unique code digest blocks cross-attempt reuse.
  const attempt = await OAuthAttempt.findOneAndUpdate(
    {
      stateHash: digest(state),
      browserHash: digest(browser),
      expiresAt: { $gt: new Date() },
      claimedAt: { $exists: false },
    },
    { $set: { claimedAt: new Date() } },
  );
  if (!attempt) throw Error();
  const { code } = callback.parse(query);
  const claim = await OAuthAttempt.updateOne(
    { _id: attempt._id },
    { $set: { codeHash: digest(code) } },
  );
  if (!claim.modifiedCount) throw Error();
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    body: new URLSearchParams({
      client_id: c.GOOGLE_CLIENT_ID!,
      client_secret: c.GOOGLE_CLIENT_SECRET!,
      code,
      redirect_uri: c.GOOGLE_REDIRECT_URI!,
      grant_type: "authorization_code",
      code_verifier: verifier(c, browser, state),
    }),
  });
  if (!response.ok) throw Error();
  const { id_token } = z
    .object({ id_token: z.string() })
    .parse(await response.json());
  const { payload } = await jwtVerify(id_token, keys, {
    algorithms: ["RS256"],
    issuer: ["https://accounts.google.com", "accounts.google.com"],
    audience: c.GOOGLE_CLIENT_ID!,
    requiredClaims: ["exp", "iat", "sub"],
    maxTokenAge: "5m",
  });
  const person = identity.parse(payload);
  if (
    digest(person.nonce) !== attempt.nonceHash ||
    payload.aud !== c.GOOGLE_CLIENT_ID ||
    (person.azp && person.azp !== c.GOOGLE_CLIENT_ID)
  )
    throw Error();
  const current = await activeSession(c, session);
  if (attempt.linkSession) {
    if (!current || attempt.linkSession !== current.sessionId) throw Error();
    const user = await User.findOneAndUpdate(
      {
        _id: current.id,
        active: true,
        email: person.email,
        googleSub: { $exists: false },
        passwordHash: { $exists: true },
      },
      { $set: { googleSub: person.sub } },
      { returnDocument: "after", runValidators: true },
    );
    if (!user) throw Error();
    return user;
  }
  if (current) throw Error();
  const known = await User.findOne({ googleSub: person.sub });
  if (known) {
    if (!known.active || known.email !== person.email) throw Error();
    return known;
  }
  if (await User.exists({ email: person.email }))
    throw new ApiError(409, "LINK_REQUIRED");
  return User.create({
    name: person.name || person.email.split("@")[0],
    email: person.email,
    googleSub: person.sub,
    role: "customer",
  });
}
