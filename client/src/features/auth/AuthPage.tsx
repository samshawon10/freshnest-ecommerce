import { notify } from "../../feedback";
import { useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import {
  ArrowRight,
  Eye,
  EyeOff,
  LockKeyhole,
  LogOut,
  UserRound,
} from "lucide-react";
import { registration, login, type Profile } from "@freshnest/shared";
import { api } from "../../api";
import { clearSupportPrivateState } from "../support/realtime";
import {
  Button,
  Form,
  Input,
  ErrorState,
  Loading,
  Notice,
  ProductImage,
} from "../../ui";
import "./auth.css";

function destination(p: Profile) {
  return p.role === "admin" ? "/admin" : "/account";
}
async function readAccount(path: string) {
  try {
    return (await api<Profile>(path)).data;
  } catch (e) {
    if ([401, 403].includes((e as { status: number }).status ?? 0)) return null;
    throw e;
  }
}
export function useAccount(admin = false) {
  const path = admin ? "auth/admin-session" : "me";
  return useQuery({
    queryKey: ["auth", path],
    queryFn: () => readAccount(path),
    retry: false,
    staleTime: 0,
    refetchInterval: 60000,
  });
}
export function AccountLink() {
  const { data } = useAccount();
  const text = data?.role === "admin" ? "Admin" : data ? "Account" : "Sign in";
  return (
    <Link
      aria-label={text}
      className="identityLink"
      to={data ? destination(data) : "/login"}
    >
      <UserRound size={20} />
      <span>{text}</span>
    </Link>
  );
}
const errors: Record<string, string> = {
  INVALID_CREDENTIALS: "Email or password is incorrect.",
  CONFLICT: "This email is already registered. Sign in to continue.",
  RATE_LIMIT: "Too many attempts. Please try again later.",
  GOOGLE_UNAVAILABLE:
    "Google sign-in is unavailable. Use your email and password.",
  INVALID_REQUEST: "Check your details and try again.",
};
function problem(e: unknown) {
  return (
    errors[(e as { code: string }).code] ??
    "Unable to reach FreshNest. Please try again."
  );
}
type Fields = { name: string; email: string; password: string };
export async function signOut(cache: ReturnType<typeof useQueryClient>) {
  try {
    await api("auth/logout", "POST", {});
  } catch (e) {
    if ((e as { status?: number }).status !== 401) throw e;
  }
  clearSupportPrivateState(cache);
  cache.clear();
  window.location.replace("/login?signedOut=1");
}
export function AuthPage() {
  const { pathname, search } = useLocation();
  const register = pathname === "/register",
    protectedPage =
      pathname.startsWith("/account") || pathname === "/admin/profile";
  const me = useAccount(pathname === "/admin/profile");
  const google = useQuery({
    queryKey: ["auth", "google", me.data?.id ?? "guest"],
    queryFn: async () =>
      (await api<{ enabled: boolean; linked: boolean }>("auth/google/status"))
        .data,
    retry: false,
    staleTime: 0,
  });
  const cache = useQueryClient(),
    navigate = useNavigate();
  const [show, setShow] = useState(false),
    [working, setWorking] = useState(false);
  const reason = new URLSearchParams(search).get("google");
  const [error, setError] = useState(
    reason === "link"
      ? "Sign in with your password, then link Google from your account."
      : reason === "failed"
        ? "Google verification failed or expired. Please try again."
        : "",
  );
  const {
    register: field,
    handleSubmit,
    setError: fieldError,
    formState: { errors: issues, isSubmitting },
  } = useForm<Fields>();
  const busy = working || isSubmitting;
  const submit = handleSubmit(async (values) => {
    setError("");
    const parsed = register
      ? registration.safeParse(values)
      : login.safeParse(values);
    if (!parsed.success) {
      for (const issue of parsed.error.issues)
        fieldError(
          issue.path[0] as keyof Fields,
          { message: issue.message },
          { shouldFocus: true },
        );
      return;
    }
    try {
      const { data } = await api<Profile>(
        register ? "auth/register" : "auth/login",
        "POST",
        parsed.data,
      );
      clearSupportPrivateState(cache);
      cache.removeQueries({
        predicate: (q) =>
          q.queryKey[0] !== "basket" && q.queryKey[0] !== "auth",
      });
      cache.setQueryData(["auth", "me"], data);
      notify(register ? "Account created." : "Signed in.");
      navigate(destination(data), { replace: true });
    } catch (e) {
      notify("Request unsuccessful.", "error");
      setError(problem(e));
    }
  });
  async function logout() {
    setWorking(true);
    setError("");
    try {
      await signOut(cache);
    } catch (e) {
      notify("Request unsuccessful.", "error");
      setError(problem(e));
      setWorking(false);
    }
  }
  async function startGoogle() {
    setWorking(true);
    setError("");
    try {
      const { data } = await api<{ url: string }>("auth/google/start", "POST", {
        link: protectedPage,
      });
      const url = new URL(data.url);
      if (
        url.origin !== "https://accounts.google.com" ||
        url.pathname !== "/o/oauth2/v2/auth"
      )
        throw Error();
      window.location.assign(url.href);
    } catch (e) {
      notify("Request unsuccessful.", "error");
      setError(problem(e));
      setWorking(false);
    }
  }
  const account = me.data;
  if (
    me.isPending ||
    (protectedPage && me.isFetching && !me.isFetchedAfterMount)
  )
    return (
      <div className="authWait">
        <Loading />
      </div>
    );
  if (me.isError)
    return (
      <div className="authWait">
        <ErrorState retry={() => void me.refetch()}>
          Unable to check your session.
        </ErrorState>
      </div>
    );
  if (!account && protectedPage)
    return (
      <Navigate
        replace
        to={pathname === "/admin/profile" ? "/account" : "/login"}
      />
    );
  if (
    account &&
    (!protectedPage ||
      (account.role === "admin" && pathname !== "/admin/profile"))
  )
    return (
      <Navigate
        replace
        to={
          destination(account) + (reason === "failed" ? "?google=failed" : "")
        }
      />
    );
  const googleButton = google.data?.linked ? (
    <Notice>Google account linked</Notice>
  ) : (
    <>
      <button
        type="button"
        className="googleButton"
        onClick={startGoogle}
        disabled={busy || !google.data?.enabled}
      >
        <span aria-hidden="true">G</span>
        {account ? "Link Google account" : "Continue with Google"}
      </button>
      {!google.isPending && !google.data?.enabled && (
        <small>Google sign-in is unavailable on this server.</small>
      )}
    </>
  );
  return (
    <section className="authFrame">
      <div className="authArt">
        <ProductImage src="/images/market.webp" alt="" loading="eager" />
        <div>
          <LockKeyhole size={20} />
          FreshNest account
        </div>
      </div>
      <div className="authCard">
        {account ? (
          <>
            <div className="eyebrow">
              {account.role === "admin" ? "Administrator" : "Customer"} account
            </div>
            <h1>Welcome, {account.name}</h1>
            <p>{account.email}</p>
            <Notice>Signed in successfully</Notice>
            {error && <Notice error>{error}</Notice>}
            {googleButton}
            <Link className="action" to="/">
              Return to shopping <ArrowRight size={17} />
            </Link>
            <Button disabled={busy} onClick={logout}>
              <LogOut size={18} />
              Sign out
            </Button>
          </>
        ) : (
          <>
            <div className="eyebrow">Your FreshNest account</div>
            <h1>{register ? "Create an account" : "Welcome back"}</h1>
            <p>
              {register
                ? "Use your email to get started."
                : "Sign in to continue shopping."}
            </p>
            {search === "?signedOut=1" && <Notice>You’ve signed out.</Notice>}
            <Form noValidate onSubmit={submit}>
              {register && (
                <Input
                  label="Full name"
                  autoComplete="name"
                  required
                  maxLength={200}
                  {...field("name")}
                  error={issues.name?.message}
                />
              )}
              <Input
                label="Email address"
                type="email"
                autoComplete="email"
                required
                maxLength={200}
                {...field("email")}
                error={issues.email?.message}
              />
              <div className="passwordField">
                <Input
                  label="Password"
                  type={show ? "text" : "password"}
                  required
                  autoComplete={register ? "new-password" : "current-password"}
                  {...field("password")}
                  error={issues.password?.message}
                />
                <button
                  type="button"
                  aria-label={show ? "Hide password" : "Show password"}
                  onClick={() => setShow(!show)}
                >
                  {show ? <EyeOff size={19} /> : <Eye size={19} />}
                </button>
                {register && (
                  <small>At least 12 characters, up to 72 UTF-8 bytes.</small>
                )}
              </div>
              {error && <Notice error>{error}</Notice>}
              <Button type="submit" disabled={busy}>
                {isSubmitting
                  ? "Please wait…"
                  : register
                    ? "Create account"
                    : "Sign in"}
                <ArrowRight size={18} />
              </Button>
            </Form>
            <div className="divider">or</div>
            {googleButton}
            <p>
              {register ? "Already registered?" : "New to FreshNest?"}{" "}
              <Link to={register ? "/login" : "/register"}>
                {register ? "Sign in" : "Create an account"}
              </Link>
            </p>
          </>
        )}
      </div>
    </section>
  );
}
