import { useState, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { Eye, EyeOff, ShieldCheck, KeyRound } from "lucide-react";
import {
  passwordChange,
  type PasswordChange,
  type SecurityMethods,
} from "@freshnest/shared";
import { Button, Form, Input, Notice, Loading, ErrorState } from "../../ui";
import { api } from "../../api";
import { clearSupportPrivateState } from "../support/realtime";
import { confirmAction, notify } from "../../feedback";
import "./security.css";

type Fields = PasswordChange & { confirmation: string };
const fields = [
  ["currentPassword", "Current password"],
  ["newPassword", "New password"],
  ["confirmation", "Confirm new password"],
] as const;

export function AccountSecurity({ accountId }: { accountId: string }) {
  const methods = useQuery({
    queryKey: ["account", "private", accountId, "security"],
    queryFn: async () => (await api<SecurityMethods>("auth/security")).data,
    retry: false,
    staleTime: 0,
  });
  if (methods.isPending) return <Loading />;
  if (methods.isError)
    return (
      <ErrorState retry={() => void methods.refetch()}>
        Unable to verify sign-in methods. Sign in again if your session has
        expired.
      </ErrorState>
    );
  const { localPassword, google } = methods.data;
  return (
    <section className="securityArea">
      <div className="securitySummary">
        <ShieldCheck size={32} aria-hidden />
        <div>
          <small>ACCOUNT PROTECTION</small>
          <h2>
            {localPassword
              ? google
                ? "Password and Google"
                : "Email and password"
              : "Google sign-in"}
          </h2>
          <p>
            {localPassword
              ? google
                ? "Changing your local password keeps Google sign-in linked."
                : "You sign in with your FreshNest password."
              : "Google manages your password. Change it in your Google Account settings."}
          </p>
        </div>
      </div>
      {localPassword && <ChangePassword />}
    </section>
  );
}

function ChangePassword() {
  const cache = useQueryClient(),
    navigate = useNavigate();
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<Fields>();
  const [shown, setShown] = useState<Partial<Record<keyof Fields, boolean>>>(
    {},
  );
  const [failure, setFailure] = useState("");
  const [sending, setSending] = useState(false);
  const locked = useRef(false);
  function clear() {
    reset();
    setShown({});
    setFailure("");
  }
  function leave(message: string, success = false) {
    clear();
    clearSupportPrivateState(cache);
    cache.clear();
    navigate("/login", { replace: true });
    void notify(message, success ? "success" : "warning");
  }
  const submit = handleSubmit(async ({ confirmation, ...input }) => {
    if (locked.current) return;
    setFailure("");
    const parsed = passwordChange.safeParse(input);
    if (!confirmation)
      setError("confirmation", { message: "Confirm your new password." });
    if (!parsed.success) {
      for (const [index, issue] of parsed.error.issues.entries()) {
        const field = issue.path[0] as keyof PasswordChange;
        setError(
          field,
          {
            message:
              issue.code === "too_big"
                ? "Use at most 72 UTF-8 bytes."
                : issue.message,
          },
          { shouldFocus: index === 0 },
        );
      }
      return;
    }
    if (!confirmation) return;
    if (input.currentPassword === input.newPassword)
      return setError(
        "newPassword",
        { message: "Choose a different password." },
        { shouldFocus: true },
      );
    if (input.newPassword !== confirmation)
      return setError(
        "confirmation",
        { message: "Passwords do not match." },
        { shouldFocus: true },
      );
    locked.current = true;
    setShown({});
    try {
      if (
        !(await confirmAction(
          "Change password?",
          "You will be signed out everywhere, including this browser.",
          "Change password",
        ))
      )
        return;
      setSending(true);
      const response = await api<{ ok: boolean }>(
        "auth/password/change",
        "POST",
        parsed.data,
      );
      if (response.data?.ok !== true) throw Error();
      leave("Password changed. Sign in with your new password.", true);
    } catch (error) {
      const { code, status } = error as { code?: string; status?: number };
      if (status === 401 || code === "STALE_SESSION")
        return leave("Your session ended. Please sign in again.");
      if (code === "INCORRECT_PASSWORD")
        return setError(
          "currentPassword",
          { message: "Current password is incorrect." },
          { shouldFocus: true },
        );
      if (code === "PASSWORD_UNCHANGED")
        return setError("newPassword", {
          message: "Choose a different password.",
        });
      const message =
        status === 429
          ? "Too many attempts. Try again in 15 minutes."
          : code === "GOOGLE_ONLY"
            ? "Your password is managed by Google."
            : "Could not confirm the change. Check your connection and retry.";
      setFailure(message);
      void notify("Password change unconfirmed.", "error");
    } finally {
      locked.current = false;
      setSending(false);
    }
  });
  return (
    <div className="accountPanel">
      <div className="accountPanelTitle">
        <div>
          <small>PASSWORD MANAGEMENT</small>
          <h2>Change password</h2>
        </div>
        <KeyRound aria-hidden />
      </div>
      <p id="passwordPolicy">
        Use at least 12 characters and at most 72 UTF-8 bytes. Choose a password
        unique to FreshNest.
      </p>
      <Form noValidate onSubmit={submit} aria-busy={isSubmitting}>
        {fields.map(([key, label]) => (
          <div className="secretField" key={key}>
            <Input
              label={label}
              {...register(key)}
              required
              readOnly={isSubmitting}
              type={shown[key] ? "text" : "password"}
              autoComplete={
                key === "currentPassword" ? "current-password" : "new-password"
              }
              aria-describedby="passwordPolicy"
              error={errors[key]?.message}
            />
            <button
              type="button"
              disabled={isSubmitting}
              aria-label={
                (shown[key] ? "Hide " : "Show ") + label.toLowerCase()
              }
              onClick={() =>
                setShown((prev) => ({ ...prev, [key]: !prev[key] }))
              }
            >
              {shown[key] ? <EyeOff size={19} /> : <Eye size={19} />}
            </button>
          </div>
        ))}
        {failure && <Notice error>{failure}</Notice>}
        <p>Changing your password signs you out on all devices.</p>
        <div className="securityActions">
          <button type="button" disabled={isSubmitting} onClick={clear}>
            Cancel
          </button>
          <Button type="submit" disabled={isSubmitting}>
            {sending ? "Changing password…" : "Change password"}
          </Button>
        </div>
      </Form>
    </div>
  );
}
