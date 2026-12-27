import mongoose, { Types } from "mongoose";
import type { Role, NotificationDTO, SupportConversationDTO, SupportMessageDTO } from "@freshnest/shared";
import { Conversation, ConversationRead, Message, Notification, Order, User } from "../../models.js";
import { ApiError } from "../../security.js";
import type { SocketSecurity } from "../../sockets.js";

export type Actor = { id: string; role: Role };
const oid = (value: string) => new Types.ObjectId(value);
const safePreview = (body: string) => body.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 140);
const notificationDto = (n: InstanceType<typeof Notification>): NotificationDTO => ({
  id: n.id,
  type: n.type,
  title: n.title,
  preview: n.preview,
  related: { type: n.relatedType, id: String(n.relatedId), ...(n.relatedSequence ? { sequence: n.relatedSequence } : {}) },
  createdAt: n.createdAt.toISOString(),
  readAt: n.readAt?.toISOString() ?? null,
});
function messageDto(message: InstanceType<typeof Message>, senderName: string): SupportMessageDTO {
  return {
    id: message.id,
    conversationId: String(message.conversation),
    sequence: message.sequence,
    senderId: String(message.sender),
    senderName,
    body: message.body,
    createdAt: message.createdAt.toISOString(),
    clientMessageId: message.clientMessageId,
  };
}
function duplicate(error: unknown) {
  return (error as { code?: number })?.code === 11000;
}

export function supportService(sockets: SocketSecurity) {
  async function conversationAccess(actor: Actor, conversationId: string) {
    const conversation = await Conversation.findById(conversationId).select("user agent status latestActivityAt lastSequence");
    if (!conversation) throw new ApiError(404, "NOT_FOUND");
    const allowed = actor.role === "customer"
      ? String(conversation.user) === actor.id
      : String(conversation.agent ?? "") === actor.id;
    if (!allowed) throw new ApiError(404, "NOT_FOUND");
    return conversation;
  }

  async function countsFor(ids: string[], userId: string) {
    if (!ids.length) return new Map<string, number>();
    const rows = await Message.aggregate<{ _id: Types.ObjectId; count: number }>([
      { $match: { conversation: { $in: ids.map(oid) }, sender: { $ne: oid(userId) } } },
      { $lookup: { from: ConversationRead.collection.name, let: { conversationId: "$conversation" }, pipeline: [
        { $match: { $expr: { $and: [{ $eq: ["$conversation", "$$conversationId"] }, { $eq: ["$user", oid(userId)] }] } } },
        { $project: { lastReadSequence: 1 } },
      ], as: "readState" } },
      { $set: { cursor: { $ifNull: [{ $first: "$readState.lastReadSequence" }, 0] } } },
      { $match: { $expr: { $gt: ["$sequence", "$cursor"] } } },
      { $group: { _id: "$conversation", count: { $sum: 1 } } },
    ]);
    return new Map(rows.map((r) => [String(r._id), r.count]));
  }

  function dto(conversation: InstanceType<typeof Conversation>, unreadCount: number, customer?: { name?: string; email?: string }, actor?: Actor): SupportConversationDTO {
    const assignedToActor = !!actor && String(conversation.agent ?? "") === actor.id;
    return {
      id: conversation.id,
      status: conversation.status,
      latestActivityAt: (conversation.latestActivityAt ?? conversation.updatedAt).toISOString(),
      ...(actor?.role !== "admin" || assignedToActor ? { lastSequence: conversation.lastSequence ?? 0 } : {}),
      unreadCount,
      assignedToMe: assignedToActor,
      ...(customer ? { customerName: customer.name, customerEmail: customer.email } : {}),
    };
  }

  async function notifyParticipants(conversationId: string, type: NotificationDTO["type"], title: string, preview: string, dedupeKey: string, sequence?: number, senderId?: string, session?: mongoose.ClientSession) {
    const conversation = await Conversation.findById(conversationId).session(session ?? null);
    if (!conversation) throw new ApiError(404, "NOT_FOUND");
    const recipients = conversation.agent
      ? [String(conversation.user), String(conversation.agent)]
      : (await User.find({ role: "admin", active: true }).select("_id").session(session ?? null)).map((u) => u.id);
    const rows = recipients.filter((id) => id !== senderId).map((userId) => ({
      user: userId,
      type: conversation.agent ? type : "support_request" as const,
      title: conversation.agent ? title : "New support request",
      preview: conversation.agent ? preview : "A customer is waiting for support.",
      relatedType: "conversation" as const,
      relatedId: conversation._id,
      ...(sequence ? { relatedSequence: sequence } : {}),
      dedupeKey: `${dedupeKey}:${userId}`,
    }));
    if (!rows.length) return [];
    return Notification.insertMany(rows, { session, ordered: true });
  }

  async function safeDelivery(userId: string, event: string, payload: unknown) {
    try {
      const user = await User.exists({ _id: userId, active: true });
      if (user) await sockets.deliverPrivate(userId, event, payload);
    } catch {
      // MongoDB remains authoritative; REST synchronization recovers missed events.
    }
  }

  async function deliverNotification(n: InstanceType<typeof Notification>) {
    const userId = String(n.user);
    const current = await Notification.findOne({ _id: n._id, user: userId }).lean();
    if (!current) return;
    if (n.relatedType === "conversation") {
      const membership = n.type === "support_request"
        ? await Conversation.exists({ _id: n.relatedId, status: "open", agent: { $exists: false } }) && await User.exists({ _id: userId, role: "admin", active: true })
        : await Conversation.exists({ _id: n.relatedId, $or: [{ user: userId }, { agent: userId }] });
      if (!membership) return;
    } else if (!(await Order.exists({ _id: n.relatedId, user: userId }))) {
      return;
    }
    await safeDelivery(userId, "notification:created", notificationDto(n));
  }

  async function deliverConversation(conversationId: string, event: string, payload: unknown, candidates: string[]) {
    for (const userId of new Set(candidates)) {
      const current = await Conversation.findById(conversationId).select("user agent");
      if (!current) return;
      const participant = String(current.user) === userId || String(current.agent ?? "") === userId;
      if (participant) await safeDelivery(userId, event, payload);
    }
  }

  async function queueChanged(conversationId: string) {
    const row = await Conversation.findById(conversationId).select("_id status latestActivityAt lastSequence agent").lean();
    if (!row || row.agent || row.status !== "open") return;
    const admins = await User.find({ role: "admin", active: true }).select("_id").lean();
    const payload = { id: String(row._id), status: row.status, latestActivityAt: (row.latestActivityAt ?? new Date()).toISOString(), unread: row.lastSequence > 0 };
    for (const admin of admins) {
      const stillEligible = await User.exists({ _id: admin._id, role: "admin", active: true });
      if (stillEligible) await safeDelivery(String(admin._id), "support:queue-updated", payload);
    }
  }

  async function startConversation(userId: string) {
    return mongoose.connection.transaction(async (session) => {
      const lock = await User.updateOne({ _id: userId, role: "customer", active: true }, { $inc: { supportRevision: 1 } }, { session });
      if (!lock.matchedCount) throw new ApiError(401, "UNAUTHORIZED");
      const current = await Conversation.find({ user: userId, status: "open" }).sort({ createdAt: 1 }).session(session);
      if (current.length > 1) throw new ApiError(409, "SUPPORT_DATA_CONFLICT");
      if (current[0]) return { conversation: current[0], created: false };
      const [conversation] = await Conversation.create([{ user: userId, status: "open", lastSequence: 0, latestActivityAt: new Date() }], { session });
      await ConversationRead.create([{ conversation: conversation!._id, user: userId, lastReadSequence: 0 }], { session });
      return { conversation: conversation!, created: true };
    });
  }

  async function listConversations(actor: Actor, view: "unassigned" | "mine" | "closed" | undefined, page: number, limit: number) {
    const match: Record<string, unknown> = actor.role === "customer"
      ? { user: actor.id }
      : view === "mine" ? { agent: actor.id, status: "open" }
        : view === "closed" ? { agent: actor.id, status: "closed" }
          : { status: "open", agent: { $exists: false } };
    const [rows, total] = await Promise.all([
      Conversation.find(match).sort({ latestActivityAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit),
      Conversation.countDocuments(match),
    ]);
    const ids = rows.map((c) => c.id);
    const unread = await countsFor(ids, actor.id);
    const includeCustomer = actor.role === "admin" && view !== undefined && view !== "unassigned";
    const users = includeCustomer && rows.length
      ? await User.find({ _id: { $in: rows.map((c) => c.user) }, active: true }).select("name email").lean()
      : [];
    const userMap = new Map(users.map((u) => [String(u._id), u]));
    return {
      data: rows.map((conversation) => dto(conversation, unread.get(conversation.id) ?? 0, userMap.get(String(conversation.user)), actor)),
      meta: { page, limit, total },
    };
  }

  async function getMessages(actor: Actor, conversationId: string, before: number | undefined, limit: number) {
    await conversationAccess(actor, conversationId);
    const filter: Record<string, unknown> = { conversation: conversationId };
    if (before !== undefined) filter.sequence = { $lt: before };
    const rows = await Message.find(filter).sort({ sequence: -1 }).limit(limit + 1);
    const hasMore = rows.length > limit;
    const messages = (hasMore ? rows.slice(0, limit) : rows).reverse();
    const senders = await User.find({ _id: { $in: [...new Set(messages.map((m) => String(m.sender)))] }, active: true }).select("name").lean();
    const names = new Map(senders.map((u) => [String(u._id), u.name]));
    return {
      data: messages.map((message) => messageDto(message, names.get(String(message.sender)) ?? "FreshNest member")),
      meta: { hasMore, nextBefore: hasMore ? messages[0]?.sequence ?? null : null },
    };
  }

  async function sendMessage(actor: Actor, conversationId: string, body: string, clientMessageId: string) {
    let created = false;
    let message!: InstanceType<typeof Message>;
    let notifications: InstanceType<typeof Notification>[] = [];
    try {
      const result = await mongoose.connection.transaction(async (session) => {
        const existing = await Message.findOne({ conversation: conversationId, sender: actor.id, clientMessageId }).session(session);
        if (existing) {
          if (existing.body !== body) throw new ApiError(409, "IDEMPOTENCY_CONFLICT");
          return { message: existing, notifications: [], created: false };
        }
        const membership = actor.role === "customer" ? { user: actor.id } : { agent: actor.id };
        const conversation = await Conversation.findOneAndUpdate(
          { _id: conversationId, status: "open", ...membership },
          { $inc: { lastSequence: 1 }, $set: { latestActivityAt: new Date() } },
          { session, returnDocument: "after" },
        );
        if (!conversation) {
          const current = await Conversation.findById(conversationId).session(session);
          if (!current || (String(current.user) !== actor.id && String(current.agent ?? "") !== actor.id)) throw new ApiError(404, "NOT_FOUND");
          throw new ApiError(409, "CONVERSATION_CLOSED");
        }
        const [saved] = await Message.create([{ conversation: conversation._id, sender: actor.id, body, clientMessageId, sequence: conversation.lastSequence }], { session });
        const rows = await notifyParticipants(conversationId, "support_message", "New support message", safePreview(body), `support:message:${saved!.id}`, saved!.sequence, actor.id, session);
        return { message: saved!, notifications: rows, created: true };
      });
      message = result.message;
      notifications = result.notifications;
      created = result.created;
    } catch (error) {
      if (duplicate(error)) {
        const existing = await Message.findOne({ conversation: conversationId, sender: actor.id, clientMessageId });
        if (existing) {
          if (existing.body !== body) throw new ApiError(409, "IDEMPOTENCY_CONFLICT");
          return { message: existing, created: false };
        }
      }
      throw error;
    }
    if (created) {
      const sender = await User.findById(actor.id).select("name").lean();
      const participants = await Conversation.findById(conversationId).select("user agent").lean();
      if (participants) await deliverConversation(conversationId, "message:created", messageDto(message, sender?.name ?? "FreshNest member"), [String(participants.user), ...(participants.agent ? [String(participants.agent)] : [])]);
      for (const notification of notifications) await deliverNotification(notification);
      if (participants && !participants.agent) await queueChanged(conversationId);
    }
    return { message, created };
  }

  async function publicMessage(message: InstanceType<typeof Message>) {
    const sender = await User.findById(message.sender).select("name").lean();
    return messageDto(message, sender?.name ?? "FreshNest member");
  }

  async function claim(actor: Actor, conversationId: string) {
    const result = await mongoose.connection.transaction(async (session) => {
      const conversation = await Conversation.findOneAndUpdate(
        { _id: conversationId, status: "open", agent: { $exists: false } },
        { $set: { agent: actor.id } },
        { session, returnDocument: "after" },
      );
      if (!conversation) {
        const existing = await Conversation.findById(conversationId).session(session);
        if (!existing) throw new ApiError(404, "NOT_FOUND");
        throw new ApiError(409, "CONVERSATION_ALREADY_CLAIMED");
      }
      await ConversationRead.updateOne({ conversation: conversation._id, user: actor.id }, { $setOnInsert: { lastReadSequence: 0 } }, { upsert: true, session });
      const rows = await Notification.insertMany([{
        user: conversation.user,
        type: "support_claimed",
        title: "Support joined your conversation",
        preview: "A FreshNest support teammate has joined the conversation.",
        relatedType: "conversation",
        relatedId: conversation._id,
        dedupeKey: `support:claimed:${conversation.id}:${actor.id}`,
      }], { session });
      return { conversation, notifications: rows };
    });
    for (const notification of result.notifications) await deliverNotification(notification);
    await deliverConversation(conversationId, "conversation:updated", { id: result.conversation.id, status: result.conversation.status, latestActivityAt: result.conversation.latestActivityAt.toISOString(), lastSequence: result.conversation.lastSequence }, [String(result.conversation.user), actor.id]);
    await queueChanged(conversationId);
    return result.conversation;
  }

  async function close(actor: Actor, conversationId: string) {
    const allowed = actor.role === "customer" ? { user: actor.id } : { agent: actor.id };
    const result = await mongoose.connection.transaction(async (session) => {
      const conversation = await Conversation.findOneAndUpdate({ _id: conversationId, status: "open", ...allowed }, { $set: { status: "closed" } }, { session, returnDocument: "after" });
      if (!conversation) {
        const existing = await Conversation.findById(conversationId).session(session);
        if (!existing || (String(existing.user) !== actor.id && String(existing.agent ?? "") !== actor.id)) throw new ApiError(404, "NOT_FOUND");
        throw new ApiError(409, "CONVERSATION_CLOSED");
      }
      const other = String(conversation.user) === actor.id ? conversation.agent : conversation.user;
      const notifications = other ? await Notification.insertMany([{
        user: other,
        type: "support_closed",
        title: "Support conversation closed",
        preview: "This support conversation is now closed.",
        relatedType: "conversation",
        relatedId: conversation._id,
        dedupeKey: `support:closed:${conversation.id}:${actor.id}`,
      }], { session }) : [];
      return { conversation, notifications };
    });
    for (const notification of result.notifications) await deliverNotification(notification);
    const participants = [String(result.conversation.user), ...(result.conversation.agent ? [String(result.conversation.agent)] : [])];
    await deliverConversation(conversationId, "conversation:updated", { id: result.conversation.id, status: result.conversation.status, latestActivityAt: result.conversation.latestActivityAt.toISOString(), lastSequence: result.conversation.lastSequence }, participants);
    if (!result.conversation.agent) await queueChanged(conversationId);
    return result.conversation;
  }

  async function markRead(actor: Actor, conversationId: string, sequence: number) {
    const conversation = await conversationAccess(actor, conversationId);
    if (sequence > conversation.lastSequence || (sequence > 0 && !(await Message.exists({ conversation: conversationId, sequence })))) throw new ApiError(400, "INVALID_READ_CURSOR");
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await mongoose.connection.transaction(async (session) => {
          await ConversationRead.updateOne({ conversation: conversationId, user: actor.id }, { $max: { lastReadSequence: sequence }, $setOnInsert: { conversation: conversationId, user: actor.id } }, { upsert: true, session });
          await Notification.updateMany({ user: actor.id, relatedType: "conversation", relatedId: conversationId, relatedSequence: { $lte: sequence }, readAt: { $exists: false } }, { $set: { readAt: new Date() } }, { session });
        });
        break;
      } catch (error) {
        if (!duplicate(error) || attempt) throw error;
      }
    }
    const current = await ConversationRead.findOne({ conversation: conversationId, user: actor.id }).select("lastReadSequence").lean();
    await deliverConversation(conversationId, "conversation:read", { conversationId, userId: actor.id, sequence: current?.lastReadSequence ?? sequence }, [String(conversation.user), ...(conversation.agent ? [String(conversation.agent)] : [])]);
    return current?.lastReadSequence ?? sequence;
  }

  async function unreadConversationCount(actor: Actor) {
    const match = actor.role === "customer"
      ? { user: oid(actor.id) }
      : { $or: [{ agent: oid(actor.id) }, { agent: { $exists: false }, status: "open" }] };
    const [row] = await Conversation.aggregate<{ total: number }>([
      { $match: match },
      { $lookup: { from: ConversationRead.collection.name, let: { cid: "$_id" }, pipeline: [
        { $match: { $expr: { $and: [{ $eq: ["$conversation", "$$cid"] }, { $eq: ["$user", oid(actor.id)] }] } } },
        { $project: { lastReadSequence: 1 } },
      ], as: "read" } },
      { $set: { cursor: { $ifNull: [{ $first: "$read.lastReadSequence" }, 0] } } },
      { $lookup: { from: Message.collection.name, let: { cid: "$_id", cursor: "$cursor" }, pipeline: [
        { $match: { $expr: { $and: [{ $eq: ["$conversation", "$$cid"] }, { $gt: ["$sequence", "$$cursor"] }, { $ne: ["$sender", oid(actor.id)] }] } } },
        { $limit: 1 },
      ], as: "unread" } },
      { $match: { "unread.0": { $exists: true } } },
      { $count: "total" },
    ]);
    return row?.total ?? 0;
  }

  async function notificationCounts(actor: Actor) {
    const [conversations, notifications] = await Promise.all([
      unreadConversationCount(actor),
      Notification.countDocuments({ user: actor.id, readAt: { $exists: false } }),
    ]);
    return { conversations, notifications };
  }

  async function listNotifications(userId: string, page: number, limit: number, unread?: "true" | "false") {
    const filter: Record<string, unknown> = { user: userId };
    if (unread === "true") filter.readAt = { $exists: false };
    if (unread === "false") filter.readAt = { $exists: true };
    const [rows, total] = await Promise.all([
      Notification.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit),
      Notification.countDocuments(filter),
    ]);
    return { data: rows.map(notificationDto), meta: { page, limit, total } };
  }

  async function markNotificationRead(userId: string, notificationId: string) {
    const notification = await Notification.findOneAndUpdate({ _id: notificationId, user: userId, readAt: { $exists: false } }, { $set: { readAt: new Date() } }, { returnDocument: "after" });
    if (!notification) {
      const exists = await Notification.exists({ _id: notificationId, user: userId });
      if (!exists) throw new ApiError(404, "NOT_FOUND");
      return;
    }
    await safeDelivery(userId, "notification:read", { id: notification.id, readAt: notification.readAt?.toISOString() });
  }

  async function markAllNotificationsRead(userId: string) {
    await Notification.updateMany({ user: userId, readAt: { $exists: false } }, { $set: { readAt: new Date() } });
    await safeDelivery(userId, "notifications:read-all", { ok: true });
  }

  return { conversationAccess, countsFor, dto, notificationDto, publicMessage, startConversation, listConversations, getMessages, sendMessage, claim, close, markRead, notificationCounts, listNotifications, markNotificationRead, markAllNotificationsRead };
}
