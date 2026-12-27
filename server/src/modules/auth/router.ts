import { bcryptCost, type SessionService } from "./sessions.js";
import { passwordChange, type SecurityMethods } from "@freshnest/shared";
import {
  Router,
  type Request,
  type RequestHandler,
  type Response,
} from "express";
import bcrypt from "bcrypt";
import { randomUUID, createHash } from "node:crypto";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { login, registration, type Profile } from "@freshnest/shared";
import { User } from "../../models.js";
import {
  activeSession,
  ApiError,
  authorize,
  cookieOptions,
  issueToken,
  validate,
  type Config,
} from "../../security.js";
import { configured, begin, finish, attemptMs } from "./google.js";

const dummy = bcrypt.hash(randomUUID(), bcryptCost);
const empty = z.strictObject({});
type Account = InstanceType<typeof User>;
function profile(user: Account): Profile {
  return { id: user.id, name: user.name, email: user.email, role: user.role! };
}
export function authentication(c: Config, sessions: SessionService) {
  const router = Router();
  const cookie = cookieOptions(c);
  const flowCookie = {
    ...cookie,
    path: "/api/v1/auth/google/callback",
    maxAge: attemptMs,
  };
  const limited = () => {
    throw new ApiError(429, "RATE_LIMIT");
  };
  const byIp = rateLimit({ windowMs: 900000, limit: 30, handler: limited });
  const byEmail = rateLimit({
    windowMs: 900000,
    limit: 10,
    handler: limited,
    keyGenerator: (_req, res) =>
      createHash("sha256").update(res.locals.body.email).digest("hex"),
  });
  async function establish(req: Request, res: Response, user: Account) {
    const old = await activeSession(c, req.cookies.session);
    if (old) await sessions.logout(old);
    res.cookie(
      "session",
      await issueToken(c, user.id, user.sessionVersion),
      cookie,
    );
  }
  router.use(["/auth", "/me"], (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.post(
    "/auth/register",
    byIp,
    validate(registration),
    byEmail,
    async (req, res) => {
      const { name, email, password } = res.locals.body;
      const user = await User.create({
        email,
        name,
        role: "customer",
        passwordHash: await bcrypt.hash(password, bcryptCost),
      });
      await establish(req, res, user);
      res.status(201).json({ data: profile(user) });
    },
  );
  router.post(
    "/auth/login",
    byIp,
    validate(login),
    byEmail,
    async (req, res) => {
      const { email, password } = res.locals.body;
      const user = await User.findOne({ email }).select("+passwordHash");
      const valid = await bcrypt.compare(
        password,
        user?.passwordHash || (await dummy),
      );
      if (!valid || !user?.passwordHash || !user.active)
        throw new ApiError(401, "INVALID_CREDENTIALS");
      await establish(req, res, user);
      res.json({ data: profile(user) });
    },
  );
  router.post("/auth/logout", validate(empty), async (req, res) => {
    const current = await activeSession(c, req.cookies.session);
    if (current) await sessions.logout(current);
    clearSession(res);
    if (!current) throw new ApiError(401, "UNAUTHORIZED");
    res.json({ data: { ok: true } });
  });
  function clearSession(res: Response) {
    const { path, httpOnly, sameSite, secure } = cookie;
    res.clearCookie("session", { path, httpOnly, sameSite, secure });
  }
  const customer = authorize(c, "customer");
  router.get(
    "/auth/security",
    customer,
    validate(empty, "query"),
    async (_req, res) => {
      const { id, version } = res.locals.user;
      const account = await User.findOne({
        _id: id,
        active: true,
        sessionVersion: version,
        role: "customer",
      }).select("+passwordHash +googleSub");
      if (!account) throw new ApiError(401, "UNAUTHORIZED");
      res.json({
        data: {
          localPassword: !!account.passwordHash,
          google: !!account.googleSub,
        } satisfies SecurityMethods,
      });
    },
  );
  router.post(
    "/auth/password/change",
    customer,
    rateLimit({
      windowMs: 900000,
      limit: 5,
      keyGenerator: (_req, res) => res.locals.user.id,
      handler: limited,
    }),
    validate(empty, "query"),
    validate(passwordChange),
    async (_req, res) => {
      await sessions.changePassword(res.locals.user, res.locals.body);
      clearSession(res);
      res.json({ data: { ok: true } });
    },
  );
  const showProfile: RequestHandler = async (_req, res) => {
    const user = await User.findOne({ _id: res.locals.user.id, active: true });
    if (!user) throw new ApiError(401, "UNAUTHORIZED");
    res.json({ data: profile(user) });
  };
  router.get("/me", authorize(c), showProfile);
  router.get("/auth/admin-session", authorize(c, "admin"), showProfile);
  router.get("/auth/google/status", async (req, res) => {
    const current = await activeSession(c, req.cookies.session);
    const linked = current
      ? !!(await User.exists({ _id: current.id, googleSub: { $exists: true } }))
      : false;
    res.json({ data: { enabled: configured(c), linked } });
  });
  router.post(
    "/auth/google/start",
    byIp,
    validate(z.strictObject({ link: z.boolean().default(false) })),
    async (req, res) => {
      const current = await activeSession(c, req.cookies.session);
      if (res.locals.body.link && !current)
        throw new ApiError(401, "UNAUTHORIZED");
      if (!res.locals.body.link && current)
        throw new ApiError(409, "ALREADY_SIGNED_IN");
      const { browser, url } = await begin(c, current?.sessionId);
      res.cookie("google_attempt", browser, flowCookie).json({ data: { url } });
    },
  );
  router.get("/auth/google/callback", byIp, async (req, res) => {
    res.set("Referrer-Policy", "no-referrer");
    let path = "/login?google=failed";
    try {
      const user = await finish(
        c,
        req.query,
        req.cookies.google_attempt,
        req.cookies.session,
      );
      await establish(req, res, user);
      path = user.role === "admin" ? "/admin" : "/account";
    } catch (e) {
      if (e instanceof ApiError && e.code === "LINK_REQUIRED")
        path = "/login?google=link";
    }
    res.clearCookie("google_attempt", {
      path: flowCookie.path,
      httpOnly: true,
      secure: flowCookie.secure,
      sameSite: flowCookie.sameSite,
    });
    res.redirect(303, c.CLIENT_ORIGIN + path);
  });
  return router;
}
