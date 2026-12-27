import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { Address, User } from "../../models.js";
import { ApiError, authorize, validate, type Config } from "../../security.js";

const profileInput = z.strictObject({ name: z.string().trim().min(1).max(200) });
const addressInput = z.strictObject({
  recipient: z.string().trim().min(1).max(200),
  phone: z.string().trim().regex(/^(\+?88)?01[3-9]\d{8}$/),
  street: z.string().trim().min(1).max(200),
  area: z.string().trim().min(1).max(200),
  district: z.string().trim().min(1).max(200),
  postcode: z.string().trim().regex(/^\d{4}$/),
});
const addressPatch = addressInput.partial().extend({ isDefault: z.boolean().optional() }).strict();
const params = z.strictObject({ id: z.string().regex(/^[a-f0-9]{24}$/) });
const empty = z.strictObject({});
type AddressFields = z.infer<typeof addressInput>;
const dto = (a: InstanceType<typeof Address>) => ({
  id: a.id,
  recipient: a.recipient,
  phone: a.phone,
  street: a.street,
  area: a.area,
  district: a.district,
  postcode: a.postcode,
  isDefault: a.isDefault,
});

// Every address mutation writes the owner's revision inside the transaction. That
// shared write serializes concurrent address operations for one customer.
async function normalize(user: string, session: mongoose.ClientSession) {
  const rows = await Address.find({ user }).sort({ createdAt: 1, _id: 1 }).session(session);
  if (!rows.length) return rows;
  const chosen = rows.find((row) => row.isDefault) ?? rows[0]!;
  const needsWrite = rows.filter((row) => row.isDefault !== (row.id === chosen.id));
  if (needsWrite.length) {
    await Address.updateMany({ _id: { $in: needsWrite.map((row) => row._id) } }, { $set: { isDefault: false } }, { session });
    await Address.updateOne({ _id: chosen._id, user }, { $set: { isDefault: true } }, { session });
    for (const row of rows) row.isDefault = row.id === chosen.id;
  }
  return rows;
}
async function locked<T>(user: string, work: (session: mongoose.ClientSession) => Promise<T>) {
  return mongoose.connection.transaction(async (session) => {
    const lock = await User.updateOne({ _id: user, active: true }, { $inc: { addressRevision: 1 } }, { session });
    if (!lock.matchedCount) throw new ApiError(401, "UNAUTHORIZED");
    return work(session);
  });
}

export function accountRouter(c: Config) {
  const r = Router();
  r.patch("/me", authorize(c, "customer"), validate(profileInput), async (_req, res) => {
    const user = await User.findOneAndUpdate(
      { _id: res.locals.user.id, active: true },
      { $set: { name: res.locals.body.name } },
      { returnDocument: "after", runValidators: true },
    ).select("name email role");
    if (!user) throw new ApiError(401, "UNAUTHORIZED");
    res.set("Cache-Control", "private, no-store").json({ data: { id: user.id, name: user.name, email: user.email, role: user.role } });
  });
  r.get("/addresses", authorize(c, "customer"), async (_req, res) => {
    const rows = await locked(res.locals.user.id, (session) => normalize(res.locals.user.id, session));
    res.set("Cache-Control", "private, no-store").json({ data: rows.map(dto), meta: { page: 1, limit: Math.max(rows.length, 1), total: rows.length } });
  });
  r.post("/addresses", authorize(c, "customer"), validate(addressInput), async (_req, res) => {
    const result = await locked(res.locals.user.id, async (session) => {
      const rows = await normalize(res.locals.user.id, session);
      const address = new Address({ ...res.locals.body as AddressFields, user: res.locals.user.id, isDefault: rows.length === 0 });
      await address.save({ session });
      return address;
    });
    res.status(201).json({ data: dto(result) });
  });
  r.patch("/addresses/:id", authorize(c, "customer"), validate(params, "params"), validate(addressPatch), async (_req, res) => {
    const result = await locked(res.locals.user.id, async (session) => {
      const rows = await normalize(res.locals.user.id, session);
      const selected = rows.find((row) => row.id === res.locals.params.id);
      if (!selected) throw new ApiError(404, "NOT_FOUND");
      const changes = res.locals.body as Partial<AddressFields> & { isDefault?: boolean };
      for (const key of ["recipient", "phone", "street", "area", "district", "postcode"] as const)
        if (changes[key] !== undefined) selected.set(key, changes[key]);
      if (changes.isDefault === true) {
        await Address.updateMany({ user: res.locals.user.id, _id: { $ne: selected._id } }, { $set: { isDefault: false } }, { session });
        selected.isDefault = true;
      }
      await selected.save({ session });
      return selected;
    });
    res.json({ data: dto(result) });
  });
  r.delete("/addresses/:id", authorize(c, "customer"), validate(params, "params"), validate(empty), async (_req, res) => {
    await locked(res.locals.user.id, async (session) => {
      const rows = await normalize(res.locals.user.id, session);
      const selected = rows.find((row) => row.id === res.locals.params.id);
      if (!selected) throw new ApiError(404, "NOT_FOUND");
      await Address.deleteOne({ _id: selected._id, user: res.locals.user.id }, { session });
      if (selected.isDefault && rows.length > 1) {
        const next = rows.find((row) => row.id !== selected.id)!;
        await Address.updateOne({ _id: next._id, user: res.locals.user.id }, { $set: { isDefault: true } }, { session });
      }
    });
    res.json({ data: { ok: true } });
  });
  return r;
}
