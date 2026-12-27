import { Drawer } from "../../Drawer";
import { useEffect, useRef, useState, type ComponentType } from "react";
import { Link, NavLink, Navigate, useLocation } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  Boxes,
  Bell,
  ChartNoAxesCombined,
  ChevronDown,
  Headset,
  Layers,
  LogOut,
  Package,
  PanelLeft,
  ReceiptText,
  Store,
  TicketPercent,
  UserRound,
  WalletCards,
} from "lucide-react";
import { AuthPage, useAccount, signOut } from "../auth/AuthPage";
import { Brand } from "../home/Store";
import { ErrorState, Loading } from "../../ui";
import { Overview } from "./Overview";
import { AdminSupport, NotificationsPage } from "../support/SupportPages";
import { useSupportCounts } from "../support/realtime";
import "./admin.css";

type Section = {
  path: string;
  title: string;
  icon: typeof Boxes;
  group: string;
  Page?: ComponentType;
};
function AdminNotifications() { return <NotificationsPage admin />; }
export const sections: Section[] = [
  {
    path: "",
    title: "Overview",
    icon: ChartNoAxesCombined,
    group: "Workspace",
    Page: Overview,
  },
  { path: "products", title: "Products", icon: Package, group: "Catalog" },
  { path: "categories", title: "Categories", icon: Layers, group: "Catalog" },
  { path: "inventory", title: "Inventory", icon: Boxes, group: "Catalog" },
  {
    path: "stock-history",
    title: "Stock history",
    icon: ReceiptText,
    group: "Catalog",
  },
  { path: "orders", title: "Orders", icon: ReceiptText, group: "Commerce" },
  { path: "payments", title: "Payments", icon: WalletCards, group: "Commerce" },
  {
    path: "promotions",
    title: "Promotions",
    icon: TicketPercent,
    group: "Commerce",
  },
  {
    path: "support",
    title: "Customer support",
    icon: Headset,
    group: "Service",
    Page: AdminSupport,
  },
  { path: "notifications", title: "Notifications", icon: Bell, group: "Service", Page: AdminNotifications },
];
function Navigation({ counts }: { counts: { conversations: number; notifications: number } }) {
  return (
    <>
      <Brand />
      <nav aria-label="Administration">
        {sections.map(({ path, title, icon: Icon, group }, i) => (
          <div key={path}>
            {group !== sections[i - 1]?.group && <small>{group}</small>}
            <NavLink
              title={title}
              aria-label={title}
              to={"/admin" + (path ? "/" + path : "")}
              end
            >
              <Icon size={19} />
              <span>{title}</span>
              {((path === "support" && counts.conversations > 0) || (path === "notifications" && counts.notifications > 0)) && <b className="adminNavBadge" aria-label={path === "support" ? `${counts.conversations} unread conversations` : `${counts.notifications} unread notifications`}>{path === "support" ? counts.conversations : counts.notifications}</b>}
            </NavLink>
          </div>
        ))}
      </nav>
      <Link to="/" title="Visit store" aria-label="Visit store">
        <Store size={19} />
        <span>Visit store</span>
      </Link>
    </>
  );
}
export default function AdminLayout() {
  const { pathname, search } = useLocation();
  const session = useAccount(true);
  const cache = useQueryClient();
  const supportCounts = useSupportCounts(session.data?.id);
  const counts = supportCounts.data ?? { conversations: 0, notifications: 0 };
  const [collapsed, setCollapsed] = useState(false),
    [open, setOpen] = useState(false),
    [signingOut, setSigningOut] = useState(false),
    [error, setError] = useState(false);
  const menu = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  const current =
    pathname === "/admin/profile"
      ? { title: "Account", Page: AuthPage }
      : sections.find((s) => s.path === pathname.split("/").slice(2).join("/"));
  useEffect(() => {
    setOpen(false);
    window.scrollTo(0, 0);
  }, [pathname]);
  useEffect(() => {
    const close = (e: Event) => {
      if (!menu.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (open && e.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("focusin", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("focusin", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  if (session.isPending || (!session.isFetchedAfterMount && session.isFetching))
    return <Loading />;
  if (session.isError)
    return (
      <ErrorState retry={() => void session.refetch()}>
        Could not verify access.
      </ErrorState>
    );
  if (!session.data || session.data.role !== "admin")
    return <Navigate replace to="/account" />;
  if (search === "?google=failed" && pathname === "/admin")
    return <Navigate replace to="/admin/profile?google=failed" />;
  if (!current) return <Navigate replace to="/admin" />;
  const { Page, title } = current;
  const user = session.data;
  return (
    <div className={"adm" + (collapsed ? " compact" : "")}>
      <a href="#workspace" className="sr-only focus:not-sr-only">
        Skip to workspace
      </a>
      <aside className="rail">
        <Navigation counts={counts} />
      </aside>

      <div className="workspace">
        <header className="adminTop">
          <button
            className="fold"
            aria-label="Toggle sidebar"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed(!collapsed)}
          >
            <PanelLeft size={20} />
          </button>
          <Drawer label="Admin navigation" breakpoint={1060}>
            <Navigation counts={counts} />
          </Drawer>
          <h1>{title === "Overview" ? "Dashboard" : title}</h1>
          <div className="identity" ref={menu}>
            <button
              aria-expanded={open}
              ref={trigger}
              aria-label="Admin profile"
              onClick={() => setOpen(!open)}
            >
              <b>{user.name.slice(0, 1).toUpperCase()}</b>
              <span>
                {user.name}
                <small>Administrator</small>
              </span>
              <ChevronDown size={16} />
            </button>
            {open && (
              <div className="profileMenu">
                <Link to="/admin/profile">
                  <UserRound size={18} />
                  My account
                </Link>
                <button
                  disabled={signingOut}
                  onClick={async () => {
                    setSigningOut(true);
                    try {
                      await signOut(cache);
                    } catch {
                      setSigningOut(false);
                      setError(true);
                    }
                  }}
                >
                  <LogOut size={18} />
                  Sign out
                </button>
                {error && <p role="alert">Sign out failed. Retry.</p>}
              </div>
            )}
          </div>
        </header>
        <main id="workspace" key={pathname}>
          {Page ? (
            <Page />
          ) : (
            <section className="sheet soon">
              <h2>{title}</h2>
              <p>
                {title === "Promotions"
                  ? "Coupons and promotions are coming soon."
                  : "This section is coming soon."}
              </p>
              <Link to="/admin">Back to overview</Link>
            </section>
          )}
        </main>
      </div>
    </div>
  );
}
