import { useEffect, useRef, useState, type FormEvent } from "react";
import { Helmet } from "react-helmet-async";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Bell, Check, CheckCheck, Headset, LoaderCircle, MessageCircle, Send, ShieldCheck, X } from "lucide-react";
import type { NotificationDTO, SupportConversationDTO, SupportMessageDTO } from "@freshnest/shared";
import { api } from "../../api";
import { notify } from "../../feedback";
import { Button, Empty, ErrorState, Loading } from "../../ui";
import { useAccount } from "../auth/AuthPage";
import { notificationListKey, supportConversationsKey, supportCountsKey, supportMessagesKey, supportPrivateKey, useSupportCounts, useSupportRealtime } from "./realtime";
import "./support.css";

type MessagePage = { data: SupportMessageDTO[]; meta?: { hasMore?: boolean; nextBefore?: number | null } };
const conversationsPath = (view?: string) => "support/conversations" + (view ? "?view=" + view : "");
const friendly = (error: unknown) => {
  const code = (error as { code?: string })?.code;
  if (code === "CONVERSATION_ALREADY_CLAIMED") return "Another teammate claimed this conversation first.";
  if (code === "CONVERSATION_CLOSED") return "This conversation is closed.";
  if (code === "IDEMPOTENCY_CONFLICT") return "That message ID was already used for different text. Start a new message.";
  if ((error as { status?: number })?.status === 404) return "This conversation is no longer available to your account.";
  return "We couldn’t complete that request. Your saved messages are still available; please try again.";
};

function useConversationList(userId: string, view?: "unassigned" | "mine" | "closed", page = 1) {
  return useQuery({
    queryKey: supportConversationsKey(userId, view, page),
    queryFn: () => api<SupportConversationDTO[]>(`${conversationsPath(view)}${view ? "&" : "?"}page=${page}&limit=50`),
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
}

export function CustomerSupport() {
  const account = useAccount();
  const cache = useQueryClient();
  const realtime = useSupportRealtime();
  const userId = account.data?.id ?? "";
  const [page, setPage] = useState(1);
  const conversations = useConversationList(userId, undefined, page);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showThread, setShowThread] = useState(false);
  const [draft, setDraft] = useState("");
  const [failed, setFailed] = useState(false);
  const pending = useRef<{ id: string; body: string } | null>(null);
  const rows = conversations.data?.data ?? [];
  const total = conversations.data?.meta?.total ?? 0;
  const selected = rows.find((c) => c.id === selectedId) ?? rows.find((c) => c.status === "open") ?? rows[0] ?? null;
  useEffect(() => { if (selected?.id && selected.id !== selectedId) setSelectedId(selected.id); }, [selected?.id, selectedId]);
  const messages = useQuery({
    queryKey: selected ? supportMessagesKey(userId, selected.id) : [...supportPrivateKey(userId), "messages", "none"],
    queryFn: async () => await api<SupportMessageDTO[]>(`support/conversations/${selected!.id}/messages?limit=50`) as MessagePage,
    enabled: !!selected,
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
  const data = messages.data as MessagePage | undefined;
  const send = useMutation({
    mutationFn: (value: { body: string; clientMessageId: string }) => api<SupportMessageDTO>(`support/conversations/${selected!.id}/messages`, "POST", value),
    onSuccess: async () => {
      pending.current = null;
      setDraft("");
      setFailed(false);
      await Promise.all([
        cache.invalidateQueries({ queryKey: supportMessagesKey(userId, selected!.id) }),
        cache.invalidateQueries({ queryKey: supportConversationsKey(userId) }),
        cache.invalidateQueries({ queryKey: supportCountsKey(userId) }),
        cache.invalidateQueries({ queryKey: notificationListKey(userId) }),
      ]);
    },
    onError: () => { setFailed(true); notify("Message not sent. Retry with the same message ID.", "error"); },
  });
  const start = useMutation({
    mutationFn: () => api<SupportConversationDTO>("support/conversations", "POST", {}),
    onSuccess: async ({ data: conversation }) => {
      setSelectedId(conversation.id);
      setShowThread(true);
      await cache.invalidateQueries({ queryKey: supportConversationsKey(userId) });
    },
    onError: (error) => notify(friendly(error), "error"),
  });
  const close = useMutation({
    mutationFn: () => api<SupportConversationDTO>(`support/conversations/${selected!.id}`, "PATCH", { action: "close" }),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: supportConversationsKey(userId) });
      await cache.invalidateQueries({ queryKey: supportMessagesKey(userId, selected!.id) });
      notify("Conversation closed.");
    },
    onError: (error) => notify(friendly(error), "error"),
  });
  useEffect(() => {
    if (!selected || !realtime.socket) return;
    realtime.socket.emit("conversation:join", { conversationId: selected.id });
    return () => { realtime.socket?.emit("conversation:leave", { conversationId: selected.id }); };
  }, [selected?.id, realtime.socket]);
  const latestSequence = data?.data.at(-1)?.sequence ?? 0;
  const readCursor = useRef(0);
  useEffect(() => {
    if (!selected || !latestSequence || latestSequence <= readCursor.current) return;
    readCursor.current = latestSequence;
    void api(`support/conversations/${selected.id}/read`, "PATCH", { sequence: latestSequence })
      .then(() => cache.invalidateQueries({ queryKey: supportCountsKey(userId) }))
      .catch(() => { readCursor.current = Math.max(0, latestSequence - 1); });
  }, [selected?.id, latestSequence, userId, cache]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!selected || selected.status !== "open" || send.isPending) return;
    pending.current ??= { id: crypto.randomUUID(), body: draft.trim() };
    if (!pending.current.body) return;
    send.mutate({ clientMessageId: pending.current.id, body: pending.current.body });
  };
  if (conversations.isPending) return <section className="supportPage"><Loading /></section>;
  if (conversations.isError) return <section className="supportPage"><ErrorState retry={() => void conversations.refetch()}>Support conversations could not be loaded.</ErrorState></section>;
  const supportList = (
    <aside className="supportList" aria-label="Your conversations">
      <div className="supportListHead"><span><Headset /> Conversations</span><small>{rows.length}</small></div>
      {rows.length ? rows.map((conversation) => (
        <button key={conversation.id} className={"supportConversation" + (selected?.id === conversation.id ? " selected" : "")} onClick={() => { setSelectedId(conversation.id); setShowThread(true); }} aria-current={selected?.id === conversation.id ? "true" : undefined}>
          <span className="supportConversationIcon"><MessageCircle /></span>
          <span className="supportConversationCopy"><b>{conversation.status === "open" ? "Support conversation" : "Previous conversation"}</b><small>{conversation.status === "open" ? "Updated " : "Closed · "}{new Date(conversation.latestActivityAt).toLocaleString("en-BD", { dateStyle: "medium", timeStyle: "short" })}</small></span>
          {conversation.unreadCount > 0 && <span className="supportBadge" aria-label={`${conversation.unreadCount} unread messages`}>{conversation.unreadCount}</span>}
        </button>
      )) : <p className="supportEmptyList">No conversations yet.</p>}
      {!rows.some((c) => c.status === "open") && <Button className="supportStart" disabled={start.isPending} onClick={() => start.mutate()}>{start.isPending ? "Starting…" : "Start a conversation"}</Button>}
      {total > 50 && <div className="supportListPages"><button disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button><span>{page} / {Math.ceil(total / 50)}</span><button disabled={page >= Math.ceil(total / 50)} onClick={() => setPage((value) => value + 1)}>Next</button></div>}
    </aside>
  );
  return <section className="supportPage">
    <Helmet><title>Customer support | FreshNest</title><meta name="robots" content="noindex, nofollow" /></Helmet>
    <header className="supportHeading"><div><small>FRESHNEST CARE</small><h2>Customer support</h2><p>Send a message and our team will get back to you here.</p></div><Connection state={realtime.state} /></header>
    <div className={`supportLayout customerSupportLayout${showThread ? " conversationSelected" : ""}`}>
      {supportList}
      <section className="supportThread" aria-label="Support conversation">
        {!selected ? <div className="supportBlank"><Headset /><h3>We’re here to help</h3><p>Start a support conversation whenever you need a hand.</p><Button disabled={start.isPending} onClick={() => start.mutate()}>Start a conversation</Button></div> : <>
          <header className="supportThreadHead"><div><small>{selected.status === "open" ? "SUPPORT TEAM" : "CLOSED CONVERSATION"}</small><h3>Conversation</h3></div>{selected.status === "open" && <Button className="supportClose" disabled={close.isPending} onClick={() => close.mutate()}><X size={16} /> Close conversation</Button>}<button className="supportBack" onClick={() => setShowThread(false)} aria-label="Back to conversations"><ArrowLeft /></button></header>
          <div className="supportMessages" aria-live="polite">
            {messages.isPending ? <Loading /> : messages.isError ? <ErrorState retry={() => void messages.refetch()}>Message history could not be loaded.</ErrorState> : data?.data.length ? data.data.map((message) => <article className={message.senderId === userId ? "supportBubble own" : "supportBubble"} key={message.id} data-sequence={message.sequence}><div>{message.body}</div><footer><span>{message.senderId === userId ? "You" : "FreshNest support"}</span><time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleString("en-BD", { dateStyle: "medium", timeStyle: "short" })}</time></footer></article>) : <div className="supportBlank"><MessageCircle /><h3>No messages yet</h3><p>Send the first message and we’ll take it from there.</p></div>}
          </div>
          {selected.status === "open" ? <form className="supportComposer" onSubmit={submit}><label className="sr-only" htmlFor="support-message">Your message</label><textarea id="support-message" rows={2} maxLength={2000} value={draft} onChange={(event) => { setDraft(event.target.value); if (failed && pending.current) pending.current.body = event.target.value.trim(); }} placeholder={realtime.state === "connected" ? "Write a message…" : "Write a message; it will send when the connection is available…"} disabled={send.isPending} /><div className="supportComposerFoot"><small>{failed ? "Message failed. Retry keeps the same message ID." : "Your message is saved securely with FreshNest support."}</small><Button type="submit" disabled={send.isPending || (!draft.trim() && !failed)}>{send.isPending ? <LoaderCircle className="supportSpin" size={16} /> : <Send size={16} />}{failed ? "Retry message" : "Send message"}</Button></div>{send.isError && <p className="supportError" role="alert">{friendly(send.error)}</p>}</form> : <div className="supportClosed"><ShieldCheck /> This conversation is closed. Start a new conversation if you need more help.</div>}
        </>}
      </section>
    </div>
  </section>;
}

function Connection({ state }: { state: string }) {
  const text = state === "connected" ? "Connected" : state === "reconnecting" ? "Reconnecting" : state === "connecting" ? "Connecting" : "Offline";
  return <span className={`supportConnection ${state}`} aria-live="polite"><i />{text}</span>;
}

export function AdminSupport() {
  const account = useAccount(true);
  const cache = useQueryClient();
  const realtime = useSupportRealtime();
  const userId = account.data?.id ?? "";
  const [view, setView] = useState<"unassigned" | "mine" | "closed">("unassigned");
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const conversations = useConversationList(userId, view, page);
  const rows = conversations.data?.data ?? [];
  const total = conversations.data?.meta?.total ?? 0;
  const selected = rows.find((c) => c.id === selectedId) ?? null;
  const messages = useQuery({
    queryKey: selected?.assignedToMe ? supportMessagesKey(userId, selected.id) : [...supportPrivateKey(userId), "messages", "unassigned"],
    queryFn: async () => await api<SupportMessageDTO[]>(`support/conversations/${selected!.id}/messages?limit=50`) as MessagePage,
    enabled: !!selected?.assignedToMe,
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
  const claim = useMutation({
    mutationFn: (id: string) => api<SupportConversationDTO>(`support/conversations/${id}`, "PATCH", { action: "claim" }),
    onSuccess: async ({ data: conversation }) => {
      setView("mine");
      setSelectedId(conversation.id);
      await Promise.all([cache.invalidateQueries({ queryKey: supportPrivateKey(userId) }), cache.invalidateQueries({ queryKey: supportCountsKey(userId) })]);
      notify("Conversation assigned to you.");
    },
    onError: (error) => notify(friendly(error), "error"),
  });
  const close = useMutation({
    mutationFn: (id: string) => api<SupportConversationDTO>(`support/conversations/${id}`, "PATCH", { action: "close" }),
    onSuccess: async () => { await cache.invalidateQueries({ queryKey: supportPrivateKey(userId) }); notify("Conversation closed."); },
    onError: (error) => notify(friendly(error), "error"),
  });
  const latestSequence = (messages.data as MessagePage | undefined)?.data.at(-1)?.sequence ?? 0;
  const readCursor = useRef(0);
  useEffect(() => {
    if (!selected?.assignedToMe || !latestSequence || latestSequence <= readCursor.current) return;
    readCursor.current = latestSequence;
    void api(`support/conversations/${selected.id}/read`, "PATCH", { sequence: latestSequence }).then(() => cache.invalidateQueries({ queryKey: supportCountsKey(userId) })).catch(() => { readCursor.current = Math.max(0, latestSequence - 1); });
  }, [selected?.id, selected?.assignedToMe, latestSequence, cache, userId]);
  useEffect(() => {
    if (!selected?.assignedToMe || !realtime.socket) return;
    realtime.socket.emit("conversation:join", { conversationId: selected.id });
    return () => { realtime.socket?.emit("conversation:leave", { conversationId: selected.id }); };
  }, [selected?.id, selected?.assignedToMe, realtime.socket]);
  const data = messages.data as MessagePage | undefined;
  if (conversations.isPending) return <section className="supportPage"><Loading /></section>;
  if (conversations.isError) return <section className="supportPage"><ErrorState retry={() => void conversations.refetch()}>The support queue could not be loaded.</ErrorState></section>;
  return <section className="supportPage adminSupportPage">
    <Helmet><title>Customer support | FreshNest Admin</title><meta name="robots" content="noindex, nofollow" /></Helmet>
    <header className="supportHeading"><div><small>SERVICE WORKSPACE</small><h2>Customer support</h2><p>Claim a request before opening its private conversation.</p></div><Connection state={realtime.state} /></header>
    <div className="supportTabs" role="tablist" aria-label="Support queue">
      {(["unassigned", "mine", "closed"] as const).map((tab) => <button role="tab" aria-selected={view === tab} key={tab} onClick={() => { setView(tab); setPage(1); setSelectedId(null); }}>{tab === "unassigned" ? "Unassigned" : tab === "mine" ? "My conversations" : "Closed"}</button>)}
    </div>
    <div className={`supportLayout adminSupportLayout${selected ? " conversationSelected" : ""}`}>
      <aside className="supportList" aria-label={`${view} conversations`}>
        <div className="supportListHead"><span><Headset /> {view === "unassigned" ? "Waiting queue" : view === "mine" ? "Assigned to me" : "Closed"}</span><small>{rows.length}</small></div>
        {rows.length ? rows.map((conversation) => <button key={conversation.id} className={"supportConversation" + (selected?.id === conversation.id ? " selected" : "")} onClick={() => setSelectedId(conversation.id)} aria-current={selected?.id === conversation.id ? "true" : undefined}>
          <span className="supportConversationIcon"><MessageCircle /></span>
          <span className="supportConversationCopy"><b>{conversation.customerName ?? (view === "unassigned" ? "Waiting customer" : "Customer conversation")}</b><small>{view === "unassigned" ? "Waiting since " : "Latest activity "}{new Date(conversation.latestActivityAt).toLocaleString("en-BD", { dateStyle: "medium", timeStyle: "short" })}</small></span>
          {conversation.unreadCount > 0 && <span className="supportBadge" aria-label={`${conversation.unreadCount} unread messages`}>{conversation.unreadCount}</span>}
        </button>) : <p className="supportEmptyList">{view === "unassigned" ? "No customers are waiting." : view === "mine" ? "No conversations are assigned to you." : "No closed conversations."}</p>}
        {total > 50 && <div className="supportListPages"><button disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button><span>{page} / {Math.ceil(total / 50)}</span><button disabled={page >= Math.ceil(total / 50)} onClick={() => setPage((value) => value + 1)}>Next</button></div>}
      </aside>
      <section className="supportThread" aria-label="Selected support conversation">
        {!selected ? <div className="supportBlank"><Headset /><h3>Select a conversation</h3><p>Unassigned queue entries show limited metadata until you claim them.</p></div> : !selected.assignedToMe ? <div className="supportBlank"><ShieldCheck /><small>UNASSIGNED REQUEST</small><h3>Private history is locked</h3><p>Claim the conversation to see the customer’s messages and reply.</p><Button disabled={claim.isPending} onClick={() => claim.mutate(selected.id)}>{claim.isPending ? "Claiming…" : "Claim conversation"}</Button>{claim.isError && <p className="supportError" role="alert">{friendly(claim.error)}</p>}</div> : <>
          <header className="supportThreadHead"><div><small>{selected.customerEmail ?? "AUTHORIZED CUSTOMER"}</small><h3>{selected.customerName ?? "Customer"}</h3></div>{selected.status === "open" && <Button className="supportClose" disabled={close.isPending} onClick={() => close.mutate(selected.id)}><X size={16} /> Close conversation</Button>}<button className="supportBack" onClick={() => setSelectedId(null)} aria-label="Back to support queue"><ArrowLeft /></button></header>
          <div className="supportMessages" aria-live="polite">{messages.isPending ? <Loading /> : messages.isError ? <ErrorState retry={() => void messages.refetch()}>Message history could not be loaded.</ErrorState> : data?.data.length ? data.data.map((message) => <article className={message.senderId === userId ? "supportBubble own" : "supportBubble"} key={message.id}><div>{message.body}</div><footer><span>{message.senderId === userId ? "You" : message.senderName}</span><time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleString("en-BD", { dateStyle: "medium", timeStyle: "short" })}</time></footer></article>) : <Empty>No messages in this conversation yet.</Empty>}</div>
          {selected.status === "closed" ? <div className="supportClosed"><ShieldCheck /> This conversation is closed.</div> : <AdminReply userId={userId} conversationId={selected.id} />}
        </>}
      </section>
    </div>
  </section>;
}

function AdminReply({ userId, conversationId }: { userId: string; conversationId: string }) {
  const cache = useQueryClient();
  const [body, setBody] = useState("");
  const retry = useRef<{ id: string; body: string } | null>(null);
  const mutation = useMutation({
    mutationFn: (value: { body: string; clientMessageId: string }) => api<SupportMessageDTO>(`support/conversations/${conversationId}/messages`, "POST", value),
    onSuccess: async () => { retry.current = null; setBody(""); await Promise.all([cache.invalidateQueries({ queryKey: supportMessagesKey(userId, conversationId) }), cache.invalidateQueries({ queryKey: supportPrivateKey(userId) })]); },
    onError: () => notify("Reply not sent. Retry with the same message ID.", "error"),
  });
  const submit = (event: FormEvent) => { event.preventDefault(); retry.current ??= { id: crypto.randomUUID(), body: body.trim() }; if (retry.current.body) mutation.mutate({ body: retry.current.body, clientMessageId: retry.current.id }); };
  return <form className="supportComposer" onSubmit={submit}><label className="sr-only" htmlFor="admin-support-message">Reply to customer</label><textarea id="admin-support-message" rows={2} maxLength={2000} value={body} onChange={(event) => { setBody(event.target.value); if (mutation.isError && retry.current) retry.current.body = event.target.value.trim(); }} placeholder="Write a reply…" disabled={mutation.isPending} /><div className="supportComposerFoot"><small>{mutation.isError ? "Reply failed. The retry keeps the same message ID." : "Only assigned teammates can reply."}</small><Button type="submit" disabled={mutation.isPending || !body.trim()}>{mutation.isPending ? <LoaderCircle className="supportSpin" size={16} /> : <Send size={16} />}{mutation.isError ? "Retry reply" : "Send reply"}</Button></div>{mutation.isError && <p className="supportError" role="alert">{friendly(mutation.error)}</p>}</form>;
}

export function NotificationsPage({ admin = false }: { admin?: boolean }) {
  const account = useAccount(admin);
  const cache = useQueryClient();
  const userId = account.data?.id ?? "";
  const [page, setPage] = useState(1);
  const counts = useSupportCounts(userId);
  const list = useQuery({
    queryKey: [...notificationListKey(userId), page],
    queryFn: () => api<NotificationDTO[]>(`support/notifications?page=${page}&limit=20`),
    enabled: !!userId,
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
  const readOne = useMutation({
    mutationFn: (id: string) => api(`support/notifications/${id}/read`, "PATCH", {}),
    onSuccess: async () => { await Promise.all([cache.invalidateQueries({ queryKey: notificationListKey(userId) }), cache.invalidateQueries({ queryKey: supportCountsKey(userId) })]); },
    onError: (error) => notify(friendly(error), "error"),
  });
  const readAll = useMutation({
    mutationFn: () => api("support/notifications/read-all", "PATCH", {}),
    onSuccess: async () => { await Promise.all([cache.invalidateQueries({ queryKey: notificationListKey(userId) }), cache.invalidateQueries({ queryKey: supportCountsKey(userId) })]); notify("All notifications marked read."); },
    onError: (error) => notify(friendly(error), "error"),
  });
  if (list.isPending) return <section className="supportPage"><Loading /></section>;
  if (list.isError) return <section className="supportPage"><ErrorState retry={() => void list.refetch()}>Notifications could not be loaded.</ErrorState></section>;
  const notifications = list.data.data;
  const total = list.data.meta?.total ?? 0;
  return <section className="supportPage notificationPage">
    <Helmet><title>Notifications | FreshNest</title><meta name="robots" content="noindex, nofollow" /></Helmet>
    <header className="supportHeading"><div><small>{admin ? "SERVICE WORKSPACE" : "YOUR ACCOUNT"}</small><h2>Notifications</h2><p>Updates from your FreshNest support conversations.</p></div>{(counts.data?.notifications ?? 0) > 0 && <Button disabled={readAll.isPending} onClick={() => readAll.mutate()}><CheckCheck size={17} /> Mark all read</Button>}</header>
    <div className="notificationList" aria-live="polite">
      {notifications.length ? notifications.map((notification) => <article className={"notificationCard" + (notification.readAt ? " read" : " unread")} key={notification.id}>
        <span className="notificationIcon"><Bell /></span><div className="notificationCopy"><h3>{notification.title}</h3><p>{notification.preview}</p><time dateTime={notification.createdAt}>{new Date(notification.createdAt).toLocaleString("en-BD", { dateStyle: "medium", timeStyle: "short" })}</time></div><div className="notificationActions"><Link to={admin ? "/admin/support" : "/account/support"} onClick={() => { if (!notification.readAt) readOne.mutate(notification.id); }}>{notification.type === "support_request" ? "Open support queue" : "Open conversation"}<ArrowRight size={16} /></Link>{!notification.readAt && <button aria-label={`Mark ${notification.title} read`} disabled={readOne.isPending} onClick={() => readOne.mutate(notification.id)}><Check size={17} /> Mark read</button>}</div>
      </article>) : <div className="supportBlank"><Bell /><h3>{total ? "No more notifications" : "You’re all caught up"}</h3><p>New support updates will appear here.</p></div>}
    </div>
    {total > 20 && <nav className="notificationPages" aria-label="Notification pages"><Button disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</Button><span>Page {page} of {Math.ceil(total / 20)}</span><Button disabled={page >= Math.ceil(total / 20)} onClick={() => setPage((value) => value + 1)}>Next</Button></nav>}
  </section>;
}
