import { Router } from "express";
import type { Server } from "socket.io";
import { z } from "zod";
import {
  notificationQuery,
  supportConversationAction,
  supportConversationQuery,
  supportMessageInput,
  supportMessagesQuery,
  supportReadInput,
  type Role,
} from "@freshnest/shared";
import { Conversation } from "../../models.js";
import { ApiError, authorize, validate, type Config } from "../../security.js";
import type { SocketSecurity } from "../../sockets.js";
import { supportService } from "./service.js";

const params = z.strictObject({ id: z.string().regex(/^[a-f0-9]{24}$/) });
const empty = z.strictObject({});
const dto = (conversation: InstanceType<typeof Conversation>) => ({
  id: conversation.id,
  status: conversation.status,
  latestActivityAt: (conversation.latestActivityAt ?? conversation.updatedAt).toISOString(),
  lastSequence: conversation.lastSequence ?? 0,
});
type Principal = { id: string; role: Role };

export function supportRouter(c: Config, sockets: SocketSecurity) {
  const r = Router();
  const service = supportService(sockets);
  const self = authorize(c);
  r.use((req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });

  r.post("/support/conversations", authorize(c, "customer"), validate(empty), async (_req, res) => {
    const result = await service.startConversation(res.locals.user.id);
    res.status(result.created ? 201 : 200).json({ data: dto(result.conversation) });
  });
  r.get("/support/conversations", self, validate(supportConversationQuery, "query"), async (_req, res) => {
    const { view, page, limit } = res.locals.query;
    if (res.locals.user.role === "customer" && view)
      throw new ApiError(400, "INVALID_FILTER");
    res.json(await service.listConversations(res.locals.user as Principal, view, page, limit));
  });
  r.patch("/support/conversations/:id", self, validate(params, "params"), validate(supportConversationAction), async (_req, res) => {
    const actor = res.locals.user as Principal;
    const { id } = res.locals.params;
    const { action } = res.locals.body;
    if (action === "claim") {
      if (actor.role !== "admin") throw new ApiError(403, "FORBIDDEN");
      const conversation = await service.claim(actor, id);
      return res.json({ data: dto(conversation) });
    }
    const conversation = await service.close(actor, id);
    return res.json({ data: dto(conversation) });
  });
  r.get("/support/conversations/:id/messages", self, validate(params, "params"), validate(supportMessagesQuery, "query"), async (_req, res) => {
    const { before, limit } = res.locals.query;
    res.json(await service.getMessages(res.locals.user as Principal, res.locals.params.id, before, limit));
  });
  r.post("/support/conversations/:id/messages", self, validate(params, "params"), validate(supportMessageInput), async (_req, res) => {
    const { body, clientMessageId } = res.locals.body;
    const result = await service.sendMessage(res.locals.user as Principal, res.locals.params.id, body, clientMessageId);
    res.status(result.created ? 201 : 200).json({ data: await service.publicMessage(result.message) });
  });
  r.patch("/support/conversations/:id/read", self, validate(params, "params"), validate(supportReadInput), async (_req, res) => {
    const { sequence } = res.locals.body;
    res.json({ data: { sequence: await service.markRead(res.locals.user as Principal, res.locals.params.id, sequence) } });
  });
  r.get("/support/unread-counts", self, validate(empty, "query"), async (_req, res) => {
    res.json({ data: await service.notificationCounts(res.locals.user as Principal) });
  });
  r.get("/support/notifications", self, validate(notificationQuery, "query"), async (_req, res) => {
    const { page, limit, unread } = res.locals.query;
    res.json(await service.listNotifications(res.locals.user.id, page, limit, unread));
  });
  r.patch("/support/notifications/read-all", self, validate(empty), async (_req, res) => {
    await service.markAllNotificationsRead(res.locals.user.id);
    res.json({ data: { ok: true } });
  });
  r.patch("/support/notifications/:id/read", self, validate(params, "params"), validate(empty), async (_req, res) => {
    await service.markNotificationRead(res.locals.user.id, res.locals.params.id);
    res.json({ data: { ok: true } });
  });

  return { router: r, service };
}

export function installSupportSocketEvents(io: Server, service: ReturnType<typeof supportService>) {
  io.on("connection", (socket) => {
    let windowAt = Date.now();
    let events = 0;
    socket.on("conversation:join", async (input: unknown, acknowledge?: (result: unknown) => void) => {
      try {
        if (Date.now() - windowAt >= 60_000) { windowAt = Date.now(); events = 0; }
        if (++events > 60) { socket.disconnect(true); return; }
        const { conversationId } = z.strictObject({ conversationId: z.string().regex(/^[a-f0-9]{24}$/) }).parse(input);
        await service.conversationAccess(socket.data.user as Principal, conversationId);
        await socket.join(`support:${conversationId}`);
        acknowledge?.({ ok: true });
      } catch {
        acknowledge?.({ error: "NOT_FOUND" });
      }
    });
    socket.on("conversation:leave", (input: unknown) => {
      const parsed = z.strictObject({ conversationId: z.string().regex(/^[a-f0-9]{24}$/) }).safeParse(input);
      if (parsed.success) void socket.leave(`support:${parsed.data.conversationId}`);
    });
  });
}
