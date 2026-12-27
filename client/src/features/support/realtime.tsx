import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Socket } from "socket.io-client";
import { useQueryClient } from "@tanstack/react-query";
import { useQuery } from "@tanstack/react-query";
import { useAccount } from "../auth/AuthPage";
import { notify } from "../../feedback";
import { api } from "../../api";

export type ConnectionState = "offline" | "connecting" | "connected" | "reconnecting";
let sharedSocket: Socket | null = null;
let socketOwner: string | null = null;
let socketGeneration = 0;
export function disconnectSupportSocket() {
  socketGeneration++;
  sharedSocket?.removeAllListeners();
  sharedSocket?.disconnect();
  sharedSocket = null;
  socketOwner = null;
}
async function connectSupportSocket(userId: string) {
  if (sharedSocket && socketOwner === userId) return sharedSocket;
  disconnectSupportSocket();
  const generation = socketGeneration;
  const { io } = await import("socket.io-client");
  if (generation !== socketGeneration) return null;
  socketOwner = userId;
  sharedSocket = io({ autoConnect: false, withCredentials: true, path: "/socket.io", transports: ["websocket"] });
  return sharedSocket;
}
export function clearSupportPrivateState(cache: ReturnType<typeof useQueryClient>) {
  disconnectSupportSocket();
  cache.removeQueries({ queryKey: ["support", "private"] });
}
type ContextValue = { socket: Socket | null; state: ConnectionState };
const Context = createContext<ContextValue>({ socket: null, state: "offline" });
export function useSupportRealtime() { return useContext(Context); }
export const supportPrivateKey = (userId: string) => ["support", "private", userId] as const;
export const supportCountsKey = (userId: string) => [...supportPrivateKey(userId), "counts"] as const;
export const supportConversationsKey = (userId: string, view?: string, page = 1) => [...supportPrivateKey(userId), "conversations", view ?? "customer", page] as const;
export const supportMessagesKey = (userId: string, conversationId: string) => [...supportPrivateKey(userId), "messages", conversationId] as const;
export const notificationListKey = (userId: string) => [...supportPrivateKey(userId), "notifications"] as const;
export function useSupportCounts(userId: string | undefined) {
  return useQuery({
    queryKey: userId ? supportCountsKey(userId) : ["support", "private", "guest", "counts"],
    queryFn: async () => (await api<{ conversations: number; notifications: number }>("support/unread-counts")).data,
    enabled: !!userId,
    staleTime: 15_000,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
    retry: false,
  });
}

export function SupportRealtimeProvider({ children }: { children: ReactNode }) {
  const account = useAccount();
  const cache = useQueryClient();
  const [state, setState] = useState<ConnectionState>("offline");
  const socketRef = useRef<Socket | null>(null);
  const previousUser = useRef<string | null>(null);
  const userId = account.data?.id ?? null;
  useEffect(() => {
    if (!userId) {
      if (previousUser.current) cache.removeQueries({ queryKey: supportPrivateKey(previousUser.current) });
      previousUser.current = null;
      disconnectSupportSocket();
      socketRef.current = null;
      setState("offline");
      return;
    }
    if (previousUser.current && previousUser.current !== userId)
      cache.removeQueries({ queryKey: supportPrivateKey(previousUser.current) });
    previousUser.current = userId;
    let cancelled = false;
    let socket: Socket | null = null;
    setState("connecting");
    const connected = () => {
      setState("connected");
      void cache.invalidateQueries({ queryKey: supportPrivateKey(userId) });
    };
    const disconnected = (reason: string) => {
      setState(reason === "io server disconnect" ? "offline" : "reconnecting");
      if (reason === "io server disconnect") {
        void cache.invalidateQueries({ queryKey: ["auth", "me"] });
        void cache.invalidateQueries({ queryKey: ["auth", "auth/admin-session"] });
      }
    };
    const connectionError = (error: Error) => {
      setState("reconnecting");
      if (/unauthorized/i.test(error.message)) {
        socket?.disconnect();
        setState("offline");
        void cache.invalidateQueries({ queryKey: ["auth", "me"] });
        void cache.invalidateQueries({ queryKey: ["auth", "auth/admin-session"] });
      }
    };
    const refresh = () => {
      void cache.invalidateQueries({ queryKey: supportPrivateKey(userId) });
    };
    const notice = (value: { title?: string; preview?: string }) => {
      refresh();
      if (value.title) notify(value.title, "success");
    };
    void connectSupportSocket(userId).then((connectedSocket) => {
      if (!connectedSocket || cancelled) return;
      socket = connectedSocket;
      socketRef.current = socket;
      setState(socket.connected ? "connected" : "connecting");
      socket.on("connect", connected);
      socket.on("disconnect", disconnected);
      socket.on("connect_error", connectionError);
      socket.on("message:created", refresh);
      socket.on("conversation:updated", refresh);
      socket.on("conversation:read", refresh);
      socket.on("support:queue-updated", refresh);
      socket.on("notification:created", notice);
      socket.on("notification:read", refresh);
      socket.on("notifications:read-all", refresh);
      socket.connect();
    });
    return () => {
      cancelled = true;
      socket?.off("connect", connected);
      socket?.off("disconnect", disconnected);
      socket?.off("connect_error", connectionError);
      socket?.off("message:created", refresh);
      socket?.off("conversation:updated", refresh);
      socket?.off("conversation:read", refresh);
      socket?.off("support:queue-updated", refresh);
      socket?.off("notification:created", notice);
      socket?.off("notification:read", refresh);
      socket?.off("notifications:read-all", refresh);
      if (socketOwner === userId) disconnectSupportSocket();
      socketRef.current = null;
      setState("offline");
    };
  }, [userId, cache]);
  const value = useMemo(() => ({ socket: socketRef.current, state }), [state, userId]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
