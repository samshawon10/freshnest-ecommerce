import { AccountSecurity } from "./AccountSecurity";
import { CustomerSupport, NotificationsPage } from "../support/SupportPages";
import { useSupportCounts } from "../support/realtime";
import { notify, confirmDelete } from "../../feedback";
import { Drawer } from "../../Drawer";
import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Bell,
  BookOpenText,
  Check,
  ChevronRight,
  CircleUserRound,
  Clock3,
  Headset,
  Heart,
  House,
  LogOut,
  MapPin,
  Package,
  Plus,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import type { Profile } from "@freshnest/shared";
import { api } from "../../api";
import { Button, ErrorState, Input, Loading, Notice } from "../../ui";
import { signOut, useAccount } from "../auth/AuthPage";
import "./account.css";

type Address = {
  id: string;
  recipient: string;
  phone: string;
  street: string;
  area: string;
  district: string;
  postcode: string;
  isDefault: boolean;
};
type AddressDraft = Omit<Address, "id" | "isDefault">;
const blank: AddressDraft = {
  recipient: "",
  phone: "",
  street: "",
  area: "",
  district: "",
  postcode: "",
};
const privateKey = ["account", "private"];
const addressKey = [...privateKey, "addresses"];
function friendly(e: unknown) {
  const code = (e as { code?: string })?.code;
  if (code === "INVALID_REQUEST")
    return "Check the highlighted details and try again.";
  if (code === "UNAUTHORIZED" || code === "FORBIDDEN")
    return "Your session changed. Sign in again to continue.";
  return "We couldn’t save that change. Please try again.";
}
function AddressFields({
  draft,
  setDraft,
  disabled,
  showErrors,
}: {
  draft: AddressDraft;
  setDraft: (d: AddressDraft) => void;
  disabled: boolean;
  showErrors: boolean;
}) {
  const field = (
    key: keyof AddressDraft,
    label: string,
    props: {
      maxLength?: number;
      pattern?: string;
      inputMode?: "tel" | "numeric";
    } = {},
  ) => (
    <label className="accountField">
      {label}
      <input
        required
        disabled={disabled}
        maxLength={props.maxLength ?? 200}
        inputMode={props.inputMode}
        value={draft[key]}
        onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
        aria-invalid={
          showErrors &&
          (!draft[key].trim() ||
            (key === "phone" &&
              !/^(\+?88)?01[3-9]\d{8}$/.test(draft.phone.trim())) ||
            (key === "postcode" && !/^\d{4}$/.test(draft.postcode)))
        }
      />
      {showErrors && !draft[key].trim() && (
        <small className="fieldError">Enter {label.toLowerCase()}.</small>
      )}
      {showErrors &&
        key === "phone" &&
        draft.phone.trim() &&
        !/^(\+?88)?01[3-9]\d{8}$/.test(draft.phone.trim()) && (
          <small className="fieldError">
            Enter a valid Bangladesh mobile number.
          </small>
        )}
      {showErrors &&
        key === "postcode" &&
        draft.postcode &&
        !/^\d{4}$/.test(draft.postcode) && (
          <small className="fieldError">Enter a four digit postcode.</small>
        )}
    </label>
  );
  return (
    <div className="addressFields">
      {field("recipient", "Recipient name")}
      {field("phone", "Phone number", { inputMode: "tel", maxLength: 15 })}
      {field("street", "Street address")}
      {field("area", "Area")}
      <div className="accountFieldRow">
        {field("district", "District")}
        {field("postcode", "Postcode", { inputMode: "numeric", maxLength: 4 })}
      </div>
    </div>
  );
}

export default function AccountPage() {
  const location = useLocation(),
    navigate = useNavigate(),
    cache = useQueryClient();
  const account = useAccount();
  const supportCounts = useSupportCounts(account.data?.id);
  const previousIdentity = useRef<string | undefined>(undefined);
  const section = location.pathname.split("/")[2] ?? "overview";
  const [name, setName] = useState(""),
    [editingProfile, setEditingProfile] = useState(false);
  const [draft, setDraft] = useState<AddressDraft>(blank),
    [editing, setEditing] = useState<string | null>(null),
    [formOpen, setFormOpen] = useState(false),
    [showAddressErrors, setShowAddressErrors] = useState(false);
  const addresses = useQuery({
    queryKey: addressKey,
    queryFn: async () => (await api<Address[]>("addresses")).data,
    enabled: !!account.data && account.data.role === "customer",
    retry: false,
  });
  useEffect(() => {
    if (account.data) setName(account.data.name);
  }, [account.data?.id, account.data?.name]);
  useEffect(() => {
    if (
      previousIdentity.current &&
      account.data?.id &&
      previousIdentity.current !== account.data.id
    )
      cache.removeQueries({ queryKey: privateKey });
    previousIdentity.current = account.data?.id;
  }, [account.data?.id, cache]);
  const addressDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = addressDialog.current;
    if (formOpen) dialog?.showModal();
    return () => dialog?.close();
  }, [formOpen]);
  const [leaving, setLeaving] = useState(false);
  const profileWrite = useMutation({
    onError: () => notify("Changes could not be saved.", "error"),
    mutationFn: () => api<Profile>("me", "PATCH", { name: name.trim() }),
    onSuccess: async ({ data }) => {
      cache.setQueryData(["auth", "me"], data);
      setName(data.name);
      setEditingProfile(false);
      notify("Profile updated.");
    },
  });
  useEffect(() => {
    const status =
      (addresses.error as { status?: number } | null)?.status ??
      (profileWrite.error as { status?: number } | null)?.status;
    if (status === 401 || status === 403) {
      cache.removeQueries({ queryKey: privateKey });
      void cache.invalidateQueries({ queryKey: ["auth", "me"] });
    }
  }, [addresses.error, profileWrite.error, cache]);
  const saveAddress = useMutation({
    onError: () => notify("Changes could not be saved.", "error"),
    mutationFn: async () => {
      const path = editing ? `addresses/${editing}` : "addresses";
      return api<Address>(path, editing ? "PATCH" : "POST", draft);
    },
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: addressKey });
      setFormOpen(false);
      setEditing(null);
      setDraft(blank);
      notify(editing ? "Address updated." : "Address saved.");
    },
  });
  const makeDefault = useMutation({
    onError: () => notify("Changes could not be saved.", "error"),
    mutationFn: (id: string) =>
      api<Address>(`addresses/${id}`, "PATCH", { isDefault: true }),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: addressKey });
      notify("Default address updated.");
    },
  });
  const removeAddress = useMutation({
    onError: () => notify("Changes could not be saved.", "error"),
    mutationFn: (id: string) => api<void>(`addresses/${id}`, "DELETE"),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: addressKey });
      notify("Address deleted.");
    },
  });
  if (account.isPending)
    return (
      <div className="accountLoading">
        <Loading />
      </div>
    );
  if (account.isError)
    return (
      <div className="accountLoading">
        <ErrorState retry={() => void account.refetch()}>
          Could not verify your account.
        </ErrorState>
      </div>
    );
  if (!account.data)
    return (
      <Navigate
        replace
        to="/login?next=%2Faccount"
        state={{ from: location }}
      />
    );
  if (account.data.role !== "customer") return <Navigate replace to="/admin" />;
  const links = [
    { path: "", title: "Overview", icon: House },
    { path: "profile", title: "Profile", icon: CircleUserRound },
    { path: "addresses", title: "Addresses", icon: MapPin },
    { path: "security", title: "Account security", icon: ShieldCheck },
    { path: "support", title: "Customer support", icon: Headset },
    { path: "notifications", title: "Notifications", icon: Bell },
    { path: "wishlist", title: "Wishlist", icon: Heart, href: "/wishlist" },
    {
      path: "reviews",
      title: "Reviews",
      icon: BookOpenText,
      href: "/products",
    },
  ];
  const future: Record<
    string,
    { title: string; icon: typeof Package; desc: string }
  > = {
    orders: {
      title: "Order history",
      icon: Package,
      desc: "Your order history will appear here when it is available.",
    },

  };
  const current = links.find((x) => x.path === section) ?? future[section];
  const futureSection = future[section];
  const title = current?.title ?? "Overview";
  const startEdit = (a?: Address) => {
    saveAddress.reset();
    setEditing(a?.id ?? null);
    setDraft(
      a
        ? {
            recipient: a.recipient,
            phone: a.phone,
            street: a.street,
            area: a.area,
            district: a.district,
            postcode: a.postcode,
          }
        : blank,
    );
    setShowAddressErrors(false);
    setFormOpen(true);
  };
  const submitAddress = () => {
    if (
      !draft.recipient.trim() ||
      !draft.street.trim() ||
      !draft.area.trim() ||
      !draft.district.trim() ||
      !/^\d{4}$/.test(draft.postcode) ||
      !/^(\+?88)?01[3-9]\d{8}$/.test(draft.phone.trim())
    ) {
      setShowAddressErrors(true);
      return;
    }
    if (!saveAddress.isPending) saveAddress.mutate();
  };
  const logout = (
    <button
      className="accountSignout"
      disabled={leaving}
      onClick={async () => {
        setLeaving(true);
        try {
          await signOut(cache);
        } catch {
          setLeaving(false);
          notify("Sign out failed. Please retry.", "error");
        }
      }}
    >
      <LogOut size={17} /> Sign out
    </button>
  );
  const sidebar = (
    <aside className="accountNav">
      <div className="accountNavLabel">ACCOUNT MENU</div>
      <nav aria-label="Account sections">
        {links.map(({ path, title: item, icon: Icon, href }) => (
          <Link
            key={item}
            to={href ?? `/account${path ? `/${path}` : ""}`}
            aria-current={
              !href && section === (path || "overview") ? "page" : undefined
            }
          >
            <Icon size={18} />
            <span>{item}</span>
            {path === "support" && (supportCounts.data?.conversations ?? 0) > 0 && <span className="accountNavBadge" aria-label={`${supportCounts.data!.conversations} unread conversations`}>{supportCounts.data!.conversations}</span>}
            {path === "notifications" && (supportCounts.data?.notifications ?? 0) > 0 && <span className="accountNavBadge" aria-label={`${supportCounts.data!.notifications} unread notifications`}>{supportCounts.data!.notifications}</span>}
            <ChevronRight size={15} />
          </Link>
        ))}
        <div className="accountNavLabel accountNavMore">MORE</div>
        {Object.entries(future).map(([path, item]) => (
          <Link
            key={path}
            to={`/account/${path}`}
            aria-current={section === path ? "page" : undefined}
          >
            <item.icon size={18} />
            <span>{item.title}</span>
            <ChevronRight size={15} />
          </Link>
        ))}
      </nav>
      {logout}
    </aside>
  );
  return (
    <section className="accountPage">
      <header className="accountWelcome">
        <div>
          <div className="accountEyebrow">FRESHNEST / YOUR ACCOUNT</div>
          <h1>
            {section === "overview"
              ? `Hello, ${account.data.name.split(" ")[0]}`
              : title}
          </h1>
          <p>
            {section === "overview"
              ? "Your home for personal details and delivery preferences."
              : account.data.email}
          </p>
        </div>
        <span className="accountAvatar" aria-hidden>
          {account.data.name.trim().charAt(0).toUpperCase()}
        </span>
      </header>
      <div className="accountLayout">
        <div className="accountTools">
          <Drawer label="Account navigation" breakpoint={900}>
            {sidebar}
          </Drawer>
          {logout}
        </div>
        <div className="accountDesktop">{sidebar}</div>
        <div className="accountContent">
          {section === "security" && (
            <AccountSecurity accountId={account.data.id} />
          )}
          {section === "support" && <CustomerSupport />}
          {section === "notifications" && <NotificationsPage />}
          {section === "overview" && (
            <>
              <div className="accountHero">
                <span className="accountHeroIcon">
                  <CircleUserRound size={25} />
                </span>
                <div>
                  <small>ACCOUNT OVERVIEW</small>
                  <h2>Welcome back, {account.data.name}</h2>
                  <p>
                    Manage your profile and make every delivery feel a little
                    easier.
                  </p>
                </div>
                <Link to="/account/profile" aria-label="Edit profile">
                  <ArrowRight />
                </Link>
              </div>
              <div className="accountStats">
                <Link to="/account/addresses">
                  <MapPin />
                  <b>{addresses.data?.length ?? "—"}</b>
                  <span>Saved addresses</span>
                </Link>
                <Link to="/wishlist">
                  <Heart />
                  <b>Wishlist</b>
                  <span>Your saved groceries</span>
                </Link>
                <Link to="/products">
                  <BookOpenText />
                  <b>Reviews</b>
                  <span>Browse product reviews</span>
                </Link>
              </div>
              <div className="accountPanel">
                <div className="accountPanelTitle">
                  <div>
                    <small>PERSONAL DETAILS</small>
                    <h2>Your profile</h2>
                  </div>
                  <Link to="/account/profile">
                    Edit profile <ArrowRight size={16} />
                  </Link>
                </div>
                <dl className="accountDetails">
                  <div>
                    <dt>Full name</dt>
                    <dd>{account.data.name}</dd>
                  </div>
                  <div>
                    <dt>Email address</dt>
                    <dd>{account.data.email}</dd>
                  </div>
                </dl>
              </div>
              <div className="accountPanel accountShortcuts">
                <div>
                  <Clock3 />
                  <div>
                    <h3>Order history</h3>
                    <p>
                      Order updates will be shown when order history is
                      available.
                    </p>
                  </div>
                </div>
                <Link to="/account/orders">
                  Coming soon <ArrowRight size={16} />
                </Link>
              </div>
            </>
          )}
          {section === "profile" && (
            <div className="accountPanel">
              <div className="accountPanelTitle">
                <div>
                  <small>YOUR DETAILS</small>
                  <h2>Profile information</h2>
                </div>
                {!editingProfile && (
                  <button
                    className="accountTextButton"
                    onClick={() => setEditingProfile(true)}
                  >
                    Edit profile
                  </button>
                )}
              </div>
              <p className="accountPanelIntro">
                Keep your name up to date. Your email and account role are
                protected.
              </p>
              {editingProfile ? (
                <form
                  className="accountEditForm"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!name.trim()) return;
                    profileWrite.mutate();
                  }}
                >
                  <Input
                    label="Full name"
                    autoComplete="name"
                    maxLength={200}
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    error={!name.trim() ? "Enter your name." : undefined}
                  />
                  <label className="accountField">
                    Email address
                    <input
                      value={account.data.email}
                      readOnly
                      aria-readonly="true"
                    />
                  </label>
                  <div className="accountActions">
                    <button
                      type="button"
                      className="accountTextButton"
                      onClick={() => {
                        setName(account.data!.name);
                        setEditingProfile(false);
                      }}
                    >
                      Cancel
                    </button>
                    <Button
                      type="submit"
                      disabled={profileWrite.isPending || !name.trim()}
                    >
                      {profileWrite.isPending ? "Saving…" : "Save changes"}
                    </Button>
                  </div>
                  {profileWrite.isError && (
                    <Notice error>{friendly(profileWrite.error)}</Notice>
                  )}
                  {profileWrite.isSuccess && <Notice>Profile updated.</Notice>}
                </form>
              ) : (
                <dl className="accountDetails">
                  <div>
                    <dt>Full name</dt>
                    <dd>{account.data.name}</dd>
                  </div>
                  <div>
                    <dt>Email address</dt>
                    <dd>{account.data.email}</dd>
                  </div>
                  <div>
                    <dt>Account type</dt>
                    <dd>Customer</dd>
                  </div>
                </dl>
              )}
            </div>
          )}
          {section === "addresses" && (
            <>
              <div className="accountPanel">
                <div className="accountPanelTitle">
                  <div>
                    <small>DELIVERY PREFERENCES</small>
                    <h2>Shipping addresses</h2>
                  </div>
                  <Button onClick={() => startEdit()}>
                    <Plus size={17} /> Add address
                  </Button>
                </div>
                <p className="accountPanelIntro">
                  Save your delivery details for a smoother checkout.
                </p>
                {addresses.isPending ? (
                  <Loading />
                ) : addresses.isError ? (
                  <ErrorState retry={() => void addresses.refetch()}>
                    Could not load your addresses.
                  </ErrorState>
                ) : !addresses.data?.length ? (
                  <div className="accountEmpty">
                    <span>
                      <MapPin />
                    </span>
                    <h3>No addresses saved</h3>
                    <p>Add an address to keep your delivery details ready.</p>
                    <Button onClick={() => startEdit()}>
                      <Plus size={17} /> Add your first address
                    </Button>
                  </div>
                ) : (
                  <div className="addressList">
                    {addresses.data.map((a) => (
                      <article className="addressCard" key={a.id}>
                        <div className="addressCardHead">
                          <div className="addressMark">
                            <MapPin size={19} />
                          </div>
                          <div>
                            <h3>{a.recipient}</h3>
                            <span>{a.phone}</span>
                          </div>
                          {a.isDefault && (
                            <span className="defaultBadge">
                              <Check size={14} /> DEFAULT
                            </span>
                          )}
                        </div>
                        <p>
                          {a.street}, {a.area}, {a.district} {a.postcode}
                        </p>
                        <div className="addressActions">
                          <button onClick={() => startEdit(a)}>Edit</button>
                          {!a.isDefault && (
                            <button
                              onClick={() => makeDefault.mutate(a.id)}
                              disabled={makeDefault.isPending}
                            >
                              Make default
                            </button>
                          )}
                          <button
                            className="deleteAddress"
                            onClick={async () => {
                              if (
                                await confirmDelete(
                                  `Delete the address for ${a.recipient}?`,
                                )
                              )
                                removeAddress.mutate(a.id);
                            }}
                            disabled={removeAddress.isPending}
                          >
                            <Trash2 size={15} /> Delete
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
                {(addresses.isError ||
                  saveAddress.isError ||
                  makeDefault.isError ||
                  removeAddress.isError) && (
                  <Notice error>
                    {friendly(
                      saveAddress.error ??
                        makeDefault.error ??
                        removeAddress.error ??
                        addresses.error,
                    )}
                  </Notice>
                )}
              </div>
            </>
          )}
          {futureSection && (
            <div className="accountPanel accountUnavailable">
              <span>
                <futureSection.icon size={25} />
              </span>
              <small>ACCOUNT SECTION</small>
              <h2>{futureSection.title}</h2>
              <p>{futureSection.desc}</p>
              <Link to="/account">
                Return to overview <ArrowRight size={16} />
              </Link>
            </div>
          )}
        </div>
      </div>
      {formOpen && (
        <dialog
          ref={addressDialog}
          aria-labelledby="addressFormTitle"
          onCancel={() => setFormOpen(false)}
          className="accountModalBackdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setFormOpen(false);
          }}
        >
          <section className="accountModal">
            <header>
              <div>
                <small>DELIVERY DETAILS</small>
                <h2 id="addressFormTitle">
                  {editing ? "Edit address" : "Add an address"}
                </h2>
              </div>
              <button aria-label="Close" onClick={() => setFormOpen(false)}>
                <X />
              </button>
            </header>
            <AddressFields
              draft={draft}
              setDraft={setDraft}
              disabled={saveAddress.isPending}
              showErrors={showAddressErrors}
            />
            <p className="accountPhoneHint">
              Use a valid Bangladesh mobile number, such as 01712345678.
            </p>
            {saveAddress.isError && (
              <Notice error>{friendly(saveAddress.error)}</Notice>
            )}
            <footer>
              <button
                className="accountTextButton"
                onClick={() => setFormOpen(false)}
              >
                Cancel
              </button>
              <Button disabled={saveAddress.isPending} onClick={submitAddress}>
                {saveAddress.isPending
                  ? "Saving…"
                  : editing
                    ? "Save address"
                    : "Add address"}
              </Button>
            </footer>
          </section>
        </dialog>
      )}
    </section>
  );
}
