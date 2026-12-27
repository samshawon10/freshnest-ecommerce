import type { Request } from "express";
import type { Server, Socket } from "socket.io";
import { activeSession, type Config } from "./security.js";

export type Identity = NonNullable<Awaited<ReturnType<typeof activeSession>>>;

export function secureSockets(io: Server, config: Config) {
  const clients = new Map<Socket, Identity>();
  const read = (socket: Socket) =>
    activeSession(config, (socket.request as Request).cookies.session).catch(
      () => null,
    );

  function disconnect(socket: Socket) {
    clients.delete(socket);
    if (socket.connected) socket.disconnect(true);
  }

  async function valid(socket: Socket, identity: Identity) {
    const current = await read(socket);
    if (
      !current ||
      clients.get(socket) !== identity ||
      current.sessionId !== identity.sessionId ||
      current.role !== identity.role ||
      current.version !== identity.version ||
      current.id !== identity.id ||
      Date.now() >= Math.min(current.expiresAt, identity.expiresAt)
    ) {
      disconnect(socket);
      return false;
    }
    return true;
  }

  io.use(async (socket, next) => {
    const identity = await read(socket);
    if (!identity || socket.conn.readyState !== "open")
      return next(new Error("Unauthorized"));
    // Track pending handshakes before rechecking, closing the gap with commit.
    clients.set(socket, identity);
    socket.conn.once("close", () => clients.delete(socket));
    if (!(await valid(socket, identity)) || clients.get(socket) !== identity)
      return next(new Error("Unauthorized"));
    socket.data.user = { id: identity.id, role: identity.role };
    socket.use(async (_packet, done) => {
      if (
        (await valid(socket, identity)) &&
        socket.connected &&
        clients.has(socket) &&
        Date.now() < identity.expiresAt
      )
        done();
    });
    next();
  });
  io.on("connection", (socket) => {
    const identity = clients.get(socket);
    if (!identity || identity.expiresAt <= Date.now())
      return disconnect(socket);
    const timer = setTimeout(
      () => disconnect(socket),
      identity.expiresAt - Date.now(),
    );
    timer.unref();
    socket.once("disconnect", () => {
      clearTimeout(timer);
      clients.delete(socket);
    });
  });

  return {
    revoke(
      userId: string,
      match: { sessionId: string } | { throughVersion: number },
    ) {
      for (const [socket, identity] of clients) {
        if (
          identity.id === userId &&
          ("sessionId" in match
            ? identity.sessionId === match.sessionId
            : identity.version <= match.throughVersion)
        )
          disconnect(socket);
      }
    },
    async deliverPrivate(userId: string, event: string, payload: unknown) {
      await Promise.all(
        [...clients].map(async ([socket, identity]) => {
          if (identity.id !== userId || !socket.connected) return;
          if (
            (await valid(socket, identity)) &&
            socket.connected &&
            clients.get(socket) === identity &&
            Date.now() < identity.expiresAt
          )
            socket.emit(event, payload);
        }),
      );
    },
  };
}
export type SocketSecurity = ReturnType<typeof secureSockets>;
