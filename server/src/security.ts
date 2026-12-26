import jwt from "jsonwebtoken";
import { z } from "zod";
import { id, type Role } from "@freshnest/shared";
import { User } from "./models.js";
import type { RequestHandler } from "express";
export const config = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]),
    PORT: z.coerce.number().int().min(1).max(65535),
    CLIENT_ORIGIN: z
      .url()
      .refine((s) => /^https?:/.test(s) && new URL(s).origin === s),
    MONGODB_URI: z.string().regex(/^mongodb(\+srv)?:\/\/.+/),
    JWT_SECRET: z.string().min(32),
  })
  .refine(
    (c) =>
      c.NODE_ENV !== "production" || c.CLIENT_ORIGIN.startsWith("https://"),
  );
export type Config = z.infer<typeof config>;
export const cookieOptions = (c: Config) => ({
  httpOnly: true,
  secure: c.NODE_ENV === "production" || c.CLIENT_ORIGIN.startsWith("https:"),
  sameSite: "lax" as const,
  path: "/",
  maxAge: 900000,
});
const claims = { issuer: "freshnest", audience: "freshnest-web" };
export function issueToken(c: Config, sub: string, version: number) {
  return jwt.sign({ sub: id.parse(sub), version }, c.JWT_SECRET, {
    ...claims,
    algorithm: "HS256",
    expiresIn: 900,
  });
}
export async function principal(c: Config, token: unknown) {
  if (typeof token !== "string") return null;
  let payload;
  try {
    payload = z
      .object({ sub: id, version: z.int().nonnegative(), exp: z.int() })
      .parse(
        jwt.verify(token, c.JWT_SECRET, {
          ...claims,
          algorithms: ["HS256"],
          maxAge: 900,
        }),
      );
  } catch {
    return null;
  }
  const account = await User.findOne({
    _id: payload.sub,
    sessionVersion: payload.version,
    active: true,
  }).select("role");
  return account ? { id: account.id, role: account.role } : null;
}
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}
export function authorize(c: Config, ...allowed: Role[]): RequestHandler {
  return async (req, res, next) => {
    const user = await principal(c, req.cookies.session);
    if (!user) throw new ApiError(401, "UNAUTHORIZED");
    if (allowed.length && !allowed.includes(user.role))
      throw new ApiError(403, "FORBIDDEN");
    res.locals.user = user;
    next();
  };
}
export function validate(
  schema: z.ZodType,
  source: "body" | "query" | "params" = "body",
): RequestHandler {
  return (req, res, next) => {
    res.locals[source] = schema.parse(req[source]);
    next();
  };
}
