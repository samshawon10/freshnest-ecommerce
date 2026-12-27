import mongoose from "mongoose";
import bcrypt from "bcrypt";
import { Session, User } from "../../models.js";
import { ApiError } from "../../security.js";
import type { Identity, SocketSecurity } from "../../sockets.js";
import type { PasswordChange } from "@freshnest/shared";

export const bcryptCost = 12;

export function sessionService(sockets: SocketSecurity) {
  async function logout({ id, sessionId }: Identity) {
    await Session.deleteOne({ _id: sessionId, user: id });
    sockets.revoke(id, { sessionId });
  }

  async function commitRevocation(
    id: string,
    version: number,
    change?: { actor: Identity; original: string; replacement: string },
  ) {
    await mongoose.connection.transaction(async (session) => {
      const result = await User.updateOne(
        {
          _id: id,
          active: true,
          sessionVersion: version,
          ...(change && { role: "customer", passwordHash: change.original }),
        },
        {
          $inc: { sessionVersion: 1 },
          ...(change && { $set: { passwordHash: change.replacement } }),
        },
        { session, runValidators: true },
      );
      if (result.modifiedCount !== 1) throw new ApiError(409, "STALE_SESSION");
      if (change) {
        const removed = await Session.deleteOne(
          {
            _id: change.actor.sessionId,
            user: id,
            expiresAt: { $gt: new Date() },
          },
          { session },
        );
        if (!removed.deletedCount || change.actor.expiresAt <= Date.now())
          throw new ApiError(401, "UNAUTHORIZED");
      }
      // Issuance takes the same account write lock. A newer login cannot
      // commit until this deletion has committed or aborted.
      await Session.deleteMany({ user: id }, { session });
    });
    sockets.revoke(id, { throughVersion: version });
  }

  async function changePassword(actor: Identity, input: PasswordChange) {
    const account = await User.findOne({
      _id: actor.id,
      role: "customer",
      active: true,
      sessionVersion: actor.version,
    }).select("+passwordHash");
    if (!account) throw new ApiError(401, "UNAUTHORIZED");
    const original = account.passwordHash;
    if (!original) throw new ApiError(403, "GOOGLE_ONLY");
    if (!(await bcrypt.compare(input.currentPassword, original)))
      throw new ApiError(400, "INCORRECT_PASSWORD");
    if (
      input.currentPassword === input.newPassword ||
      (await bcrypt.compare(input.newPassword, original))
    )
      throw new ApiError(400, "PASSWORD_UNCHANGED");
    const replacement = await bcrypt.hash(input.newPassword, bcryptCost);
    await commitRevocation(actor.id, actor.version, {
      actor,
      original,
      replacement,
    });
  }
  return {
    logout,
    changePassword,
    revokeAll: (id: string, expectedVersion: number) =>
      commitRevocation(id, expectedVersion),
  };
}
export type SessionService = ReturnType<typeof sessionService>;
