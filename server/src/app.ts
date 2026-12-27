import { summaryQuery } from "@freshnest/shared";
import { summarize } from "./modules/admin/summary.js";
import { authentication } from "./modules/auth/router.js";
import { planner } from "./modules/basket/router.js";
import { catalogRouter } from "./modules/catalog/router.js";
import { accountRouter } from "./modules/account/router.js";
import express, { type ErrorRequestHandler } from "express";
import { createServer } from "node:http";
import { Server } from "socket.io";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { rateLimit } from "express-rate-limit";
import mongoose from "mongoose";
import { ZodError } from "zod";
import {
  authorize,
  validate,
  ApiError,
  principal,
  type Config,
} from "./security.js";
function suspicious(value: unknown): boolean {
  return (
    !!value &&
    typeof value === "object" &&
    Object.entries(value).some(
      ([k, v]) =>
        /[$.]|^(__proto__|constructor|prototype)$/.test(k) || suspicious(v),
    )
  );
}
export function createApp(
  c: Config,
  options: { globalRequestLimit?: number } = {},
) {
  const app = express(),
    server = createServer(app);
  const cookies = cookieParser();
  app.disable("x-powered-by");
  app.use(
    helmet(),
    cors({ origin: c.CLIENT_ORIGIN, credentials: true }),
    rateLimit({
      windowMs: 60000,
      limit: options.globalRequestLimit ?? 120,
      standardHeaders: true,
      legacyHeaders: false,
      handler: () => {
        throw new ApiError(429, "RATE_LIMIT");
      },
    }),
    cookies,
  );
  app.use(
    (req, _res, next) => {
      if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
        if (
          req.get("origin") !== c.CLIENT_ORIGIN ||
          req.get("X-FreshNest") !== "1"
        )
          throw new ApiError(403, "CSRF");
        if (!req.is("application/json"))
          throw new ApiError(415, "JSON_REQUIRED");
      }
      next();
    },
    express.json({ limit: "64kb" }),
    (req, _res, next) => {
      if (suspicious(req.body) || suspicious(req.query))
        throw new ApiError(400, "INVALID_KEYS");
      next();
    },
  );
  app.get("/api/v1/health", (_req, res) => {
    if (mongoose.connection.readyState !== 1)
      throw new ApiError(503, "DATABASE_UNAVAILABLE");
    res.json({ data: { status: "ok" } });
  });
  app.use("/api/v1", authentication(c));
  app.use("/api/v1", accountRouter(c));
  app.get(
    "/api/v1/admin/summary",
    authorize(c, "admin"),
    validate(summaryQuery, "query"),
    async (_req, res) => {
      res.set("Cache-Control", "private, no-store");
      res.json({
        data: await summarize(Number(res.locals.query.days) as 7 | 30 | 90),
      });
    },
  );
  app.use("/api/v1/basket", planner);
  app.use("/api/v1", catalogRouter(c));
  app.use(() => {
    throw new ApiError(404, "NOT_FOUND");
  });
  const errors: ErrorRequestHandler = (e, _req, res, _next) => {
    const invalid =
      e instanceof ZodError ||
      e instanceof mongoose.Error.ValidationError ||
      e instanceof mongoose.Error.CastError;
    const [status, code] =
      e instanceof ApiError
        ? [e.status, e.code]
        : invalid || e.status === 400
          ? [400, "INVALID_REQUEST"]
          : e.code === 11000
            ? [409, "CONFLICT"]
            : e.status === 413
              ? [413, "BODY_TOO_LARGE"]
              : e.status === 415
                ? [415, "UNSUPPORTED_MEDIA"]
                : [500, "INTERNAL_ERROR"];
    res.status(status).json({
      error: { code, message: code.replaceAll("_", " ").toLowerCase() },
    });
  };
  app.use(errors);
  const io = new Server(server, {
    cors: { origin: c.CLIENT_ORIGIN, credentials: true },
    maxHttpBufferSize: 65536,
    allowRequest: (req, cb) => cb(null, req.headers.origin === c.CLIENT_ORIGIN),
  });
  io.engine.use(cookies);
  io.use(async (socket, next) => {
    try {
      const token = (socket.request as express.Request).cookies.session;
      const user = await principal(c, token);
      if (!user) return next(new Error("Unauthorized"));
      socket.data.user = user;
      socket.use(async (_packet, done) => {
        const current = await principal(c, token).catch(() => null);
        if (!current || current.role !== user.role) {
          socket.disconnect(true);
          return;
        }
        done();
      });
      next();
    } catch {
      next(new Error("Unauthorized"));
    }
  });
  return { app, server, io };
}
